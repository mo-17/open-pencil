//! Variable maps merged layer by layer rather than replaced
//! (`packages/fig/src/node-change/variable/bindings.ts` and `variable/maps.ts`).

use crate::model::{
    GUID, NodeChange, PluginData, VariableDataMap, VariableDataMapEntry, VariableField,
    VariableModeBySetMap, VariableModeBySetMapEntry,
};

const OPEN_PENCIL_PLUGIN: &str = "open-pencil";
const BOUND_VARIABLES: &str = "boundVariables";
const EXPORT_SETTINGS: &str = "exportSettings";

fn is_plugin_field(entry: &PluginData, key: &str) -> bool {
    entry.plugin_id.as_deref() == Some(OPEN_PENCIL_PLUGIN) && entry.key.as_deref() == Some(key)
}

/// Merge named plug-in claims and clear aliases invalidated by a replacement paint list.
pub(super) fn apply_plugin_data_claim(base: &NodeChange, patch: &mut NodeChange) {
    let incoming = patch.plugin_data().map(Vec::as_slice).unwrap_or_default();
    let authored = |key| incoming.iter().any(|entry| is_plugin_field(entry, key));
    let clears_exports = patch.export_settings().is_some() && !authored(EXPORT_SETTINGS);
    let clears_fills = patch.fill_paints().is_some() && !authored(BOUND_VARIABLES);
    let clears_strokes = patch.stroke_paints().is_some() && !authored(BOUND_VARIABLES);
    let merge_entries = !incoming.is_empty();
    if !merge_entries && patch.plugin_data().is_some() {
        return;
    }
    if !(merge_entries || clears_exports || clears_fills || clears_strokes) {
        return;
    }
    let inherited = base.plugin_data().map(Vec::as_slice).unwrap_or_default();
    if !merge_entries && inherited.is_empty() {
        return;
    }
    let mut entries = Vec::<PluginData>::new();
    if merge_entries {
        for entry in inherited.iter().chain(incoming) {
            if let Some(previous) = entries
                .iter_mut()
                .find(|known| known.plugin_id == entry.plugin_id && known.key == entry.key)
            {
                *previous = entry.clone();
            } else {
                entries.push(entry.clone());
            }
        }
    } else {
        entries.extend_from_slice(inherited);
    }
    if clears_exports {
        entries.retain(|entry| !is_plugin_field(entry, EXPORT_SETTINGS));
    }
    if clears_fills || clears_strokes {
        for entry in &mut entries {
            if !is_plugin_field(entry, BOUND_VARIABLES) {
                continue;
            }
            let Some(value) = entry.value.as_deref() else {
                continue;
            };
            if let Ok(serde_json::Value::Object(mut bindings)) = serde_json::from_str(value) {
                bindings.retain(|key, _| {
                    !(clears_fills && key.starts_with("fills/")
                        || clears_strokes && key.starts_with("strokes/"))
                });
                entry.value = Some(serde_json::Value::Object(bindings).to_string());
            }
        }
    }
    patch.set_plugin_data(Some(entries));
}

fn entries(map: Option<&VariableDataMap>) -> &[VariableDataMapEntry] {
    map.and_then(|map| map.entries.as_deref())
        .unwrap_or_default()
}

/// The field a binding binds, or `None` for one the file's schema does not name.
pub(super) fn field_of(entry: &VariableDataMapEntry) -> Option<&VariableField> {
    entry
        .variable_field
        .as_ref()
        .filter(|field| !matches!(field, VariableField::Unlisted(name) if name.is_empty()))
}

/// Where a binding is kept: in a layer's parameter map or its legacy map, at an entry.
#[derive(Clone, Copy)]
pub struct Binding {
    pub parameters: bool,
    pub entry: usize,
}

/// Where a layer's variable bindings are kept: its legacy map's entries, then its parameter
/// map's, one per bound field, the later winning in the earlier one's place
/// (`variableConsumptionEntries`).
pub fn bindings(node: &NodeChange) -> Vec<Binding> {
    let mut unkeyed = Vec::new();
    let mut keyed: Vec<(&VariableField, Binding)> = Vec::new();
    let maps = [
        (false, node.variable_consumption_map()),
        (true, node.parameter_consumption_map()),
    ];
    for (parameters, map) in maps {
        for (entry, value) in entries(map).iter().enumerate() {
            let at = Binding { parameters, entry };
            match field_of(value) {
                Some(field) => match keyed.iter_mut().find(|(key, _)| *key == field) {
                    Some((_, existing)) => *existing = at,
                    None => keyed.push((field, at)),
                },
                None => unkeyed.push(at),
            }
        }
    }
    unkeyed.extend(keyed.into_iter().map(|(_, at)| at));
    unkeyed
}

/// A layer's variable bindings, as `bindings` finds them.
pub fn consumption(node: &NodeChange) -> Vec<&VariableDataMapEntry> {
    bindings(node)
        .into_iter()
        .map(|Binding { parameters, entry }| {
            let map = if parameters {
                node.parameter_consumption_map()
            } else {
                node.variable_consumption_map()
            };
            &entries(map)[entry]
        })
        .collect()
}

/// The parameter map a layer leaves on what it lands on: the bindings below it with its own
/// over them, field by field, or `None` when it binds nothing (`mergeVariableConsumptionMaps`).
pub fn merge_consumption(base: &NodeChange, patch: &NodeChange) -> Option<VariableDataMap> {
    let incoming = consumption(patch);
    if incoming.is_empty() {
        return None;
    }
    let mut merged: Vec<VariableDataMapEntry> = Vec::new();
    for entry in consumption(base).into_iter().chain(incoming) {
        let existing = field_of(entry).and_then(|field| {
            merged
                .iter()
                .position(|previous| field_of(previous) == Some(field))
        });
        match existing {
            Some(at) => merged[at] = entry.clone(),
            None => merged.push(entry.clone()),
        }
    }
    Some(VariableDataMap {
        entries: Some(merged),
    })
}

/// The mode map a claim leaves: the modes below it with its own over them per collection, a
/// claim without a mode clearing its collection, and entries naming no local collection kept
/// after the rest (`mergeVariableModeMaps`).
pub fn merge_modes(base: &NodeChange, patch: &NodeChange) -> Option<VariableModeBySetMap> {
    let incoming = patch.variable_mode_by_set_map()?;
    let listed = |map: Option<&VariableModeBySetMap>| {
        map.and_then(|map| map.entries.clone()).unwrap_or_default()
    };
    let mut unresolved: Vec<VariableModeBySetMapEntry> = Vec::new();
    let mut by_collection: Vec<(GUID, VariableModeBySetMapEntry)> = Vec::new();
    let all = listed(base.variable_mode_by_set_map())
        .into_iter()
        .chain(listed(Some(incoming)));
    for entry in all {
        let Some(collection) = entry
            .variable_set_id
            .as_ref()
            .and_then(|set| set.guid.clone())
        else {
            unresolved.push(entry);
            continue;
        };
        let at = by_collection.iter().position(|(key, _)| *key == collection);
        match (at, entry.variable_mode_id.is_some()) {
            (Some(at), true) => by_collection[at].1 = entry,
            (None, true) => by_collection.push((collection, entry)),
            (Some(at), false) => _ = by_collection.remove(at),
            (None, false) => {}
        }
    }
    let mut merged: Vec<VariableModeBySetMapEntry> =
        by_collection.into_iter().map(|(_, entry)| entry).collect();
    merged.extend(unresolved);
    Some(VariableModeBySetMap {
        entries: Some(merged),
    })
}
