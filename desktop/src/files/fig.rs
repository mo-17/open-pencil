use std::{collections::HashSet, io::Write};

use serde_with::SerializeDisplay;
use tauri::ipc::{InvokeBody, Request, Response};

const NATIVE_FIG_BUILD_MAGIC: &[u8; 8] = b"OPFIGIPC";
const NATIVE_FIG_BUILD_VERSION: u32 = 1;
const FIG_KIWI_VERSION_PRESENT: u32 = 1;
const BOARD_PRESENT: u32 = 2;
const DEFAULT_FIG_KIWI_VERSION: u32 = 101;
const DEFAULT_COMPRESSION_LEVEL: i32 = 3;

struct ImageEntry<'a> {
    name: &'a str,
    data: &'a [u8],
}

struct FigBuildPayload<'a> {
    schema_deflated: &'a [u8],
    kiwi_data: &'a [u8],
    thumbnail_png: &'a [u8],
    meta_json: &'a str,
    images: Vec<ImageEntry<'a>>,
    fig_kiwi_version: Option<u32>,
    compression_level: Option<i32>,
    board: bool,
}

struct PayloadReader<'a> {
    data: &'a [u8],
    offset: usize,
}

impl<'a> PayloadReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, offset: 0 }
    }

    fn bytes(&mut self, len: usize, label: &str) -> Result<&'a [u8], String> {
        let end = self
            .offset
            .checked_add(len)
            .ok_or_else(|| format!("{label} length overflow"))?;
        if end > self.data.len() {
            return Err(format!("Native .fig payload is truncated at {label}"));
        }
        let value = &self.data[self.offset..end];
        self.offset = end;
        Ok(value)
    }

    fn u32(&mut self, label: &str) -> Result<u32, String> {
        let bytes: [u8; 4] = self
            .bytes(4, label)?
            .try_into()
            .map_err(|_| format!("Native .fig payload is truncated at {label}"))?;
        Ok(u32::from_le_bytes(bytes))
    }

    fn text(&mut self, len: usize, label: &str) -> Result<&'a str, String> {
        std::str::from_utf8(self.bytes(len, label)?)
            .map_err(|_| format!("Native .fig payload contains invalid UTF-8 in {label}"))
    }

    fn finish(self) -> Result<(), String> {
        if self.offset == self.data.len() {
            Ok(())
        } else {
            Err("Native .fig payload contains trailing bytes".into())
        }
    }
}

fn validate_image_name(name: &str, seen: &mut HashSet<String>) -> Result<(), String> {
    let relative = name
        .strip_prefix("images/")
        .ok_or_else(|| "Native .fig image name must start with images/".to_string())?;
    if relative.is_empty()
        || name.contains('\\')
        || name.contains('\0')
        || relative
            .split('/')
            .any(|segment| segment.is_empty() || segment == "." || segment == "..")
    {
        return Err(format!("Unsafe native .fig image name: {name}"));
    }
    if !seen.insert(name.to_string()) {
        return Err(format!("Duplicate native .fig image name: {name}"));
    }
    Ok(())
}

fn parse_build_payload(data: &[u8]) -> Result<FigBuildPayload<'_>, String> {
    let mut reader = PayloadReader::new(data);
    if reader.bytes(NATIVE_FIG_BUILD_MAGIC.len(), "magic")? != NATIVE_FIG_BUILD_MAGIC {
        return Err("Invalid native .fig payload magic".into());
    }
    let envelope_version = reader.u32("envelope version")?;
    if envelope_version != NATIVE_FIG_BUILD_VERSION && envelope_version != 2 {
        return Err(format!(
            "Unsupported native .fig payload version: {envelope_version}"
        ));
    }
    let flags = reader.u32("flags")?;
    if flags & !(FIG_KIWI_VERSION_PRESENT | BOARD_PRESENT) != 0 {
        return Err(format!("Unsupported native .fig payload flags: {flags}"));
    }
    let raw_fig_kiwi_version = reader.u32("fig-kiwi version")?;
    if flags & FIG_KIWI_VERSION_PRESENT == 0 && raw_fig_kiwi_version != 0 {
        return Err("Absent fig-kiwi version must be encoded as zero".into());
    }
    let schema_len = reader.u32("schema length")? as usize;
    let kiwi_len = reader.u32("Kiwi length")? as usize;
    let thumbnail_len = reader.u32("thumbnail length")? as usize;
    let meta_len = reader.u32("metadata length")? as usize;
    let image_count = reader.u32("image count")? as usize;
    let compression_level = if envelope_version == 2 {
        Some(reader.u32("compression level")? as i32)
    } else {
        None
    };
    let schema_deflated = reader.bytes(schema_len, "schema")?;
    let kiwi_data = reader.bytes(kiwi_len, "Kiwi data")?;
    let thumbnail_png = reader.bytes(thumbnail_len, "thumbnail")?;
    let meta_json = reader.text(meta_len, "metadata")?;
    if schema_deflated.is_empty() || kiwi_data.is_empty() || thumbnail_png.is_empty() {
        return Err(
            "Native .fig payload requires non-empty schema, Kiwi data, and thumbnail".into(),
        );
    }
    if image_count > reader.data.len().saturating_sub(reader.offset) / 8 {
        return Err("Native .fig payload image count exceeds remaining data".into());
    }

    let mut images = Vec::with_capacity(image_count);
    let mut names = HashSet::with_capacity(image_count);
    for index in 0..image_count {
        let name_len = reader.u32(&format!("image {index} name length"))? as usize;
        let data_len = reader.u32(&format!("image {index} data length"))? as usize;
        let name = reader.text(name_len, &format!("image {index} name"))?;
        validate_image_name(name, &mut names)?;
        let data = reader.bytes(data_len, &format!("image {index} data"))?;
        images.push(ImageEntry { name, data });
    }
    reader.finish()?;

    Ok(FigBuildPayload {
        schema_deflated,
        kiwi_data,
        thumbnail_png,
        meta_json,
        images,
        compression_level,
        board: flags & BOARD_PRESENT != 0,
        fig_kiwi_version: (flags & FIG_KIWI_VERSION_PRESENT != 0).then_some(raw_fig_kiwi_version),
    })
}

fn build_fig_file_bytes(payload: &[u8]) -> Result<Vec<u8>, String> {
    let payload = parse_build_payload(payload)?;
    let fig_kiwi = write_fig_canvas(
        payload.schema_deflated,
        payload.kiwi_data,
        payload.fig_kiwi_version.unwrap_or(DEFAULT_FIG_KIWI_VERSION),
        payload.compression_level,
        if payload.board {
            b"fig-jam."
        } else {
            b"fig-kiwi"
        },
    )
    .map_err(|error| error.to_string())?;

    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);

    zip.start_file("canvas.fig", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(&fig_kiwi).map_err(|e| e.to_string())?;
    zip.start_file("thumbnail.png", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(payload.thumbnail_png)
        .map_err(|e| e.to_string())?;
    zip.start_file("meta.json", options)
        .map_err(|e| e.to_string())?;
    zip.write_all(payload.meta_json.as_bytes())
        .map_err(|e| e.to_string())?;
    for image in payload.images {
        zip.start_file(image.name, options)
            .map_err(|e| e.to_string())?;
        zip.write_all(image.data).map_err(|e| e.to_string())?;
    }

    Ok(zip.finish().map_err(|e| e.to_string())?.into_inner())
}

#[tauri::command]
pub async fn build_fig_file(
    request: tauri::ipc::Request<'_>,
) -> Result<tauri::ipc::Response, String> {
    let payload = match request.body() {
        tauri::ipc::InvokeBody::Raw(data) => data.to_vec(),
        _ => return Err("build_fig_file requires a raw binary IPC payload".into()),
    };
    let bytes = tauri::async_runtime::spawn_blocking(move || build_fig_file_bytes(&payload))
        .await
        .map_err(|error| format!("Native .fig build worker failed: {error}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Why a save's document data could not be compressed.
#[derive(Debug, thiserror::Error, SerializeDisplay)]
pub enum CompressError {
    #[error("compress_fig_canvas needs a raw request body")]
    NotRaw,
    #[error("missing x-fig-schema-length")]
    NoSchemaLength,
    #[error("invalid x-fig-schema-length")]
    InvalidSchemaLength,
    #[error("x-fig-schema-length is past the request body")]
    SchemaPastBody,
    #[error("missing or unknown x-fig-kind")]
    UnknownKind,
    #[error("a canvas chunk exceeds 4 GiB")]
    ChunkTooLarge,
    #[error(transparent)]
    Zstd(#[from] std::io::Error),
    #[error(transparent)]
    Task(#[from] tauri::Error),
}

/// Compresses a save's document data into its `canvas.fig` entry on a blocking thread, since high
/// zstd levels take seconds. `schemaDeflated` followed by `kiwiData` arrive as one raw request
/// body, and `x-fig-schema-length` says where the first ends. The images stay in the webview,
/// which writes the archive around the result, so they never cross IPC.
#[tauri::command]
pub async fn compress_fig_canvas(request: Request<'_>) -> Result<Response, CompressError> {
    let InvokeBody::Raw(body) = request.body() else {
        return Err(CompressError::NotRaw);
    };
    let headers = request.headers();
    let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok());
    let (schema, kiwi) = split_body(body, header("x-fig-schema-length"))?;
    let version = header("x-fig-version")
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(DEFAULT_FIG_KIWI_VERSION);
    let compression_level =
        header("x-fig-compression-level").and_then(|value| value.parse::<i32>().ok());
    let kind_header = canvas_header(header("x-fig-kind"))?;
    let (schema_deflated, kiwi_data) = (schema.to_vec(), kiwi.to_vec());

    tauri::async_runtime::spawn_blocking(move || {
        write_fig_canvas(
            &schema_deflated,
            &kiwi_data,
            version,
            compression_level,
            kind_header,
        )
    })
    .await?
    .map(Response::new)
}

/// The deflated schema and the Kiwi data a request body holds, split where its
/// `x-fig-schema-length` says the schema ends.
fn split_body<'b>(
    body: &'b [u8],
    schema_length: Option<&str>,
) -> Result<(&'b [u8], &'b [u8]), CompressError> {
    let at: usize = schema_length
        .ok_or(CompressError::NoSchemaLength)?
        .parse()
        .map_err(|_| CompressError::InvalidSchemaLength)?;
    body.split_at_checked(at)
        .ok_or(CompressError::SchemaPastBody)
}

/// The header a canvas of this kind starts with; a `.fig`, `.jam` and `.deck` differ only in it.
fn canvas_header(kind: Option<&str>) -> Result<&'static [u8; 8], CompressError> {
    match kind {
        Some("design") => Ok(b"fig-kiwi"),
        Some("board") => Ok(b"fig-jam."),
        Some("slides") => Ok(b"fig-deck"),
        _ => Err(CompressError::UnknownKind),
    }
}

/// The `fig-kiwi` container Figma reads as a document's data.
fn write_fig_canvas(
    schema_deflated: &[u8],
    kiwi_data: &[u8],
    version: u32,
    compression_level: Option<i32>,
    kind_header: &'static [u8; 8],
) -> Result<Vec<u8>, CompressError> {
    let levels = zstd::compression_level_range();
    let level = compression_level
        .unwrap_or(DEFAULT_COMPRESSION_LEVEL)
        .clamp(*levels.start(), *levels.end());
    // Figma rejects zstd frames that do not declare their decompressed size.
    let mut encoder = zstd::Encoder::new(Vec::new(), level)?;
    encoder.include_contentsize(true)?;
    encoder.set_pledged_src_size(Some(kiwi_data.len() as u64))?;
    encoder.write_all(kiwi_data)?;
    let zstd_data = encoder.finish()?;

    let fig_kiwi_len = 20usize
        .checked_add(schema_deflated.len())
        .and_then(|len| len.checked_add(zstd_data.len()))
        .ok_or(CompressError::ChunkTooLarge)?;
    let mut fig_kiwi = Vec::with_capacity(fig_kiwi_len);
    fig_kiwi.extend_from_slice(kind_header);
    fig_kiwi.extend_from_slice(&version.to_le_bytes());
    fig_kiwi.extend_from_slice(&chunk_length(schema_deflated)?.to_le_bytes());
    fig_kiwi.extend_from_slice(schema_deflated);
    fig_kiwi.extend_from_slice(&chunk_length(&zstd_data)?.to_le_bytes());
    fig_kiwi.extend_from_slice(&zstd_data);

    Ok(fig_kiwi)
}

/// A chunk's length as the container's `u32` field holds it.
fn chunk_length(chunk: &[u8]) -> Result<u32, CompressError> {
    u32::try_from(chunk.len()).map_err(|_| CompressError::ChunkTooLarge)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    fn push_u32(out: &mut Vec<u8>, value: u32) {
        out.extend_from_slice(&value.to_le_bytes());
    }

    fn payload(version: Option<u32>, images: &[(&str, &[u8])]) -> Vec<u8> {
        let schema = [1, 2, 3];
        let kiwi = [4, 5, 6, 7];
        let thumbnail = [0x89, 0x50, 0x4e, 0x47];
        let meta = br#"{"version":1}"#;
        let mut out = NATIVE_FIG_BUILD_MAGIC.to_vec();
        push_u32(&mut out, NATIVE_FIG_BUILD_VERSION);
        push_u32(
            &mut out,
            if version.is_some() {
                FIG_KIWI_VERSION_PRESENT
            } else {
                0
            },
        );
        push_u32(&mut out, version.unwrap_or(0));
        push_u32(&mut out, schema.len() as u32);
        push_u32(&mut out, kiwi.len() as u32);
        push_u32(&mut out, thumbnail.len() as u32);
        push_u32(&mut out, meta.len() as u32);
        push_u32(&mut out, images.len() as u32);
        out.extend_from_slice(&schema);
        out.extend_from_slice(&kiwi);
        out.extend_from_slice(&thumbnail);
        out.extend_from_slice(meta);
        for (name, data) in images {
            push_u32(&mut out, name.len() as u32);
            push_u32(&mut out, data.len() as u32);
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(data);
        }
        out
    }

    #[test]
    fn parses_and_builds_raw_payload_with_custom_version_and_images() {
        let payload = payload(Some(77), &[("images/a", &[8, 9]), ("images/b", &[10])]);
        let parsed = parse_build_payload(&payload).expect("payload parses");
        assert_eq!(parsed.fig_kiwi_version, Some(77));
        assert_eq!(parsed.kiwi_data, [4, 5, 6, 7]);
        assert_eq!(parsed.images.len(), 2);

        let output = build_fig_file_bytes(&payload).expect("archive builds");
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(output)).expect("valid zip");
        let mut canvas = Vec::new();
        archive
            .by_name("canvas.fig")
            .expect("canvas entry")
            .read_to_end(&mut canvas)
            .expect("canvas bytes");
        assert_eq!(&canvas[..8], b"fig-kiwi");
        assert_eq!(u32::from_le_bytes(canvas[8..12].try_into().unwrap()), 77);
        let schema_len = u32::from_le_bytes(canvas[12..16].try_into().unwrap()) as usize;
        let compressed_len_offset = 16 + schema_len;
        let compressed_len = u32::from_le_bytes(
            canvas[compressed_len_offset..compressed_len_offset + 4]
                .try_into()
                .unwrap(),
        ) as usize;
        let compressed = &canvas[compressed_len_offset + 4..][..compressed_len];
        assert_eq!(zstd::decode_all(compressed).unwrap(), [4, 5, 6, 7]);
        assert_eq!(archive.by_name("images/a").unwrap().size(), 2);
        assert_eq!(archive.by_name("images/b").unwrap().size(), 1);
    }

    #[test]
    fn parses_v2_signed_compression_without_changing_document_data() {
        for level in [-5_i32, 3, 22] {
            let mut bytes = payload(Some(77), &[("images/a", &[8, 9])]);
            bytes[8..12].copy_from_slice(&2_u32.to_le_bytes());
            bytes.splice(40..40, level.to_le_bytes());
            let parsed = parse_build_payload(&bytes).expect("v2 payload parses");
            assert_eq!(parsed.compression_level, Some(level));
            assert_eq!(parsed.kiwi_data, [4, 5, 6, 7]);
            assert_eq!(parsed.images[0].data, [8, 9]);
            assert!(build_fig_file_bytes(&bytes).is_ok());
        }
    }

    #[test]
    fn defaults_version_and_rejects_malformed_envelopes() {
        let valid = payload(None, &[]);
        let output = build_fig_file_bytes(&valid).expect("archive builds");
        let mut archive = zip::ZipArchive::new(std::io::Cursor::new(output)).expect("valid zip");
        let mut canvas = Vec::new();
        archive
            .by_name("canvas.fig")
            .unwrap()
            .read_to_end(&mut canvas)
            .unwrap();
        assert_eq!(
            u32::from_le_bytes(canvas[8..12].try_into().unwrap()),
            DEFAULT_FIG_KIWI_VERSION
        );

        let mut bad_magic = valid.clone();
        bad_magic[0] = b'X';
        assert!(parse_build_payload(&bad_magic).is_err());
        let mut bad_version = valid.clone();
        bad_version[8..12].copy_from_slice(&4u32.to_le_bytes());
        assert!(parse_build_payload(&bad_version).is_err());
        let mut bad_flags = valid.clone();
        bad_flags[12..16].copy_from_slice(&4u32.to_le_bytes());
        assert!(parse_build_payload(&bad_flags).is_err());
        assert!(parse_build_payload(&valid[..valid.len() - 1]).is_err());
        let mut trailing = valid.clone();
        trailing.push(0);
        assert!(parse_build_payload(&trailing).is_err());
    }

    #[test]
    fn rejects_unsafe_and_duplicate_image_names() {
        for name in ["asset", "images/../asset", "images/a\\b", "images/"] {
            assert!(parse_build_payload(&payload(None, &[(name, &[1])])).is_err());
        }
        assert!(
            parse_build_payload(&payload(None, &[("images/a", &[1]), ("images/a", &[2])])).is_err()
        );
        let mut invalid_utf8 = payload(None, &[("images/a", &[1])]);
        let name_offset = invalid_utf8
            .windows("images/a".len())
            .position(|window| window == b"images/a")
            .unwrap();
        invalid_utf8[name_offset] = 0xff;
        assert!(parse_build_payload(&invalid_utf8).is_err());
    }

    #[test]
    fn splits_the_body_where_the_schema_ends() {
        let body = [1, 2, 3, 4];
        assert_eq!(
            split_body(&body, Some("1")).unwrap(),
            (&body[..1], &body[1..])
        );
        // A schema may fill the body, leaving no Kiwi data, or be empty.
        assert_eq!(split_body(&body, Some("4")).unwrap(), (&body[..], &[][..]));
        assert_eq!(split_body(&body, Some("0")).unwrap(), (&[][..], &body[..]));
        assert!(matches!(
            split_body(&body, Some("5")),
            Err(CompressError::SchemaPastBody)
        ));
        assert!(matches!(
            split_body(&body, Some("four")),
            Err(CompressError::InvalidSchemaLength)
        ));
        assert!(matches!(
            split_body(&body, None),
            Err(CompressError::NoSchemaLength)
        ));
    }

    #[test]
    fn names_the_document_kind_in_its_header() {
        for (kind, expected) in [
            ("design", b"fig-kiwi"),
            ("board", b"fig-jam."),
            ("slides", b"fig-deck"),
        ] {
            let header = canvas_header(Some(kind)).unwrap();
            let canvas = write_fig_canvas(&[], &[1, 2, 3], 101, Some(3), header).unwrap();
            assert_eq!(&canvas[..8], expected);
        }
        assert!(canvas_header(Some("spreadsheet")).is_err());
        assert!(canvas_header(None).is_err());
    }

    #[test]
    fn lays_out_the_version_and_both_chunks_by_their_lengths() {
        let schema = [9, 8, 7, 6];
        let data = b"kiwi message";
        let canvas = write_fig_canvas(&schema, data, 101, None, b"fig-kiwi").unwrap();
        let word = |at: usize| u32::from_le_bytes(canvas[at..at + 4].try_into().unwrap());
        assert_eq!(word(8), 101);
        assert_eq!(word(12), 4);
        assert_eq!(&canvas[16..20], &schema);
        let frame = &canvas[24..];
        assert_eq!(word(20) as usize, frame.len());
        assert_eq!(zstd::decode_all(frame).unwrap(), data);
    }
}
