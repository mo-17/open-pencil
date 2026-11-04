#!/usr/bin/env bash
# Execute only as deploy. The caller sends public signed packages, never keys.
set -Eeuo pipefail
umask 077
base=$1
run_id=$2
batch_sha=$3
operator_sha=$4
[[ $base =~ ^/[a-zA-Z0-9/._-]+$ ]] || exit 1
[[ $run_id =~ ^[a-z0-9][a-z0-9_-]{0,63}$ && $batch_sha =~ ^[a-f0-9]{64}$ && $operator_sha =~ ^[a-f0-9]{64}$ ]] || exit 1
run=$base/expansions/$run_id
cli=("$base/current/bun" "$base/current/cli.js")
[[ -f "$run/operator-cli.js" && ! -L "$run/operator-cli.js" && $(sha256sum "$run/operator-cli.js" | cut -d ' ' -f 1) == "$operator_sha" ]] || { echo 'Operator CLI differs from the reviewed build' >&2; exit 1; }
publish_cli=("$base/current/bun" "$run/operator-cli.js")
[[ -s "$run/batch.json" ]] || exit 1
python3 - "$run" "$batch_sha" <<'PY'
import hashlib,json,pathlib,sys
root=pathlib.Path(sys.argv[1]); expected=sys.argv[2]
data=(root/'batch.json').read_bytes()
if hashlib.sha256(data).hexdigest()!=expected: raise SystemExit('Uploaded batch digest mismatch')
batch=json.loads(data)
if len(batch['plugins'])!=1: raise SystemExit('Expected exactly one plugin')
for item in batch['plugins']:
    for name,expected in [(item['manifestFile'],item['manifestSha256']),(item['listingFile'],item['listingSha256'])]:
        path=root/'packages'/name
        if path.is_symlink() or not path.is_file() or path.name!=name or hashlib.sha256(path.read_bytes()).hexdigest()!=expected: raise SystemExit('Uploaded package bytes differ from the approved batch')
PY
read_field() { python3 - "$run/batch.json" "$1" <<'PYFIELD'
import json,sys
print(json.load(open(sys.argv[1]))[sys.argv[2]])
PYFIELD
}
marketplace_id=$(read_field marketplaceId)
public_base_url=$(read_field publicBaseUrl)
publisher_id=$(read_field publisherId)
root_key_id=$(read_field rootKeyId)
common=(--database "$base/data/state.sqlite" --artifacts "$base/data/artifacts" --marketplace-id "$marketplace_id" --public-base-url "$public_base_url" --json)
if [[ -f "$run/handoff.json" ]]; then
    "${cli[@]}" publication reserve "${common[@]}" --handoff "$run/handoff.json"
    exit 0
fi
if [[ ! -f "$run/state-before.sqlite" ]]; then
    python3 - "$base/data/state.sqlite" "$run/state-before.sqlite" <<'PY'
import pathlib,sqlite3,sys
with sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True) as source:
    with sqlite3.connect(sys.argv[2]) as target: source.backup(target)
PY
fi
python3 - "$run/batch.json" <<'PY' > "$run/plugin-ids.txt"
import json,sys
for item in json.load(open(sys.argv[1]))['plugins']: print(item['id'])
PY
status_for() {
    python3 - "$base/data/state.sqlite" "$run/batch.json" "$1" "$2" <<'PY'
import json,pathlib,sqlite3,sys
with sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+'?mode=ro',uri=True) as db:
    state=json.loads(db.execute('SELECT state_json FROM marketplace_state WHERE id=1').fetchone()[0])
batch=json.load(open(sys.argv[2])); plugin=sys.argv[3]; kind=sys.argv[4]
item=next(p for p in batch['plugins'] if p['id']==plugin)
expected_listing={**item['listing'],'categories':sorted(item['listing']['categories'])}
publisher=next((p for p in state['publishers'] if p['id']==batch['publisherId']),None)
key=next((k for k in state['publisherKeys'] if k['keyId']==batch['publisherKeyId']),None)
if not publisher or publisher['status']!='active' or not key or key['status']!='active' or key['publisherId']!=batch['publisherId']: raise SystemExit('Existing publisher/key is not active')
if kind=='ownership':
    found=next((o for o in state['ownerships'] if o['pluginId']==plugin),None)
    if found and found['publisherId']!=batch['publisherId']: raise SystemExit('Ownership belongs to another publisher')
elif kind=='submission':
    submission_id='visual-'+batch['runId']
    found=next((s for s in state['submissions'] if s['id']==submission_id),None)
    if found and (found['publisherId']!=batch['publisherId'] or found['coordinate']!={'pluginId':plugin,'version':item['version'],'channel':'stable'} or found['manifestDigest']!=item['manifestDigest'] or found['listing']!=expected_listing): raise SystemExit('Existing submission differs from approved package')
else: raise SystemExit('Invalid status query')
print(found['status'] if found else 'absent')
PY
}
while IFS= read -r plugin; do
    [[ $plugin =~ ^[a-z0-9][a-z0-9._-]{0,127}$ ]] || exit 1
    ownership=$(status_for "$plugin" ownership)
    if [[ $ownership == absent ]]; then
        "${cli[@]}" publisher ownership-request "${common[@]}" --plugin "$plugin" --publisher "$publisher_id" --actor "publisher:$publisher_id"
        ownership=requested
    fi
    if [[ $ownership == requested ]]; then
        "${cli[@]}" publisher ownership-status "$plugin" "${common[@]}" --status active --actor admin:visual-publisher
    elif [[ $ownership != active ]]; then echo 'Unexpected ownership status' >&2; exit 1; fi
    submission_id=visual-$run_id
    status=$(status_for "$plugin" submission)
    if [[ $status == absent ]]; then
        "${cli[@]}" submission import "${common[@]}" --id "$submission_id" --publisher "$publisher_id" --channel stable --manifest "$run/packages/$plugin.manifest.json" --listing "$run/packages/$plugin.listing.json" --actor "publisher:$publisher_id"
        status=$(status_for "$plugin" submission)
    fi
    if [[ $status == awaiting_review ]]; then
        "${cli[@]}" review "$submission_id" "${common[@]}" --status approved --actor admin:visual-publisher
        status=approved
    fi
    if [[ $status == approved ]]; then
        "${publish_cli[@]}" submission publish "$submission_id" "${common[@]}" --actor admin:visual-publisher
    elif [[ $status != published ]]; then echo 'Unexpected submission status' >&2; exit 1; fi
done < "$run/plugin-ids.txt"
"${cli[@]}" publication request "${common[@]}" --public-key "$base/config/root-public.pem" --root-key-id "$root_key_id" --purpose routine --output "$run/handoff.json" > "$run/request-result.json"
