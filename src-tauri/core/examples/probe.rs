//! Headless driver for the persistence core, used by the process-level tests.
//!
//! It exists so the TypeScript end-to-end tests can exercise the *real* pipeline
//! binary instead of a mock:
//!
//! - `probe serve` speaks one JSON request per line, mirroring the Tauri command
//!   envelope (`{"cmd","args"}` → `{"ok","data"}` / `{"ok","error"}`), so the
//!   production `TauriStorageClient` runs unmodified with only `invoke` injected.
//! - `probe crash --dir <dir> --json-file <file> --crash-at <boundary>` runs a save
//!   and kills the process at that pipeline boundary, so INV-1 is asserted against a
//!   genuinely aborted process rather than a simulated error.
//! - `probe boundaries` prints the boundary names, keeping the test matrix and the
//!   implementation in sync from one source of truth.
//!
//! Requires the `test-support` feature; it is not part of the shipped app.

use std::fs;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;

use plotpin_core::test_support::{save_with_crash, Op};
use plotpin_core::SaveGate;
use serde_json::{json, Value};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("serve") => serve(),
        Some("boundaries") => {
            // One JSON object per line: the crash matrix's names and whether each
            // step can run without a previous live file. The tests read this instead
            // of hard-coding pipeline knowledge on the TypeScript side.
            for op in Op::ALL {
                println!(
                    "{}",
                    json!({ "name": op.name(), "needsLive": op.needs_live() })
                );
            }
            Ok(())
        }
        Some("crash") => crash(&args[1..]),
        _ => {
            eprintln!(
                "usage: probe <serve|boundaries|crash --dir <dir> --json-file <file> --crash-at <boundary>>"
            );
            std::process::exit(2);
        }
    };

    if let Err(error) = result {
        eprintln!("probe: {error}");
        std::process::exit(1);
    }
}

/// Read requests until stdin closes, answering each on its own line.
fn serve() -> io::Result<()> {
    let gate = SaveGate::new();
    let stdin = io::stdin();
    let mut stdout = io::stdout();

    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let response = handle_request(&gate, &line);
        writeln!(stdout, "{response}")?;
        stdout.flush()?;
    }
    Ok(())
}

fn handle_request(gate: &SaveGate, request: &str) -> Value {
    let request: Value = match serde_json::from_str(request) {
        Ok(value) => value,
        Err(error) => return json!({ "ok": false, "error": transport(&error.to_string()) }),
    };

    match request.get("cmd").and_then(Value::as_str) {
        Some("save_campaign") => {
            let args = request.get("args").cloned().unwrap_or(Value::Null);
            let dir = match args.get("dir").and_then(Value::as_str) {
                Some(dir) => PathBuf::from(dir),
                None => return json!({ "ok": false, "error": transport("missing args.dir") }),
            };
            let json = match args.get("json").and_then(Value::as_str) {
                Some(json) => json,
                None => return json!({ "ok": false, "error": transport("missing args.json") }),
            };
            match gate.save(&dir, json) {
                Ok(receipt) => json!({ "ok": true, "data": receipt }),
                Err(error) => json!({ "ok": false, "error": error }),
            }
        }
        Some("load_campaign") => {
            let dir = match request
                .get("args")
                .and_then(|args| args.get("dir"))
                .and_then(Value::as_str)
            {
                Some(dir) => PathBuf::from(dir),
                None => return json!({ "ok": false, "error": transport("missing args.dir") }),
            };
            match plotpin_core::load_campaign(&dir) {
                Ok(outcome) => json!({ "ok": true, "data": outcome }),
                Err(error) => json!({ "ok": false, "error": error }),
            }
        }
        Some("restore_campaign_backup") => {
            let dir = match request
                .get("args")
                .and_then(|args| args.get("dir"))
                .and_then(Value::as_str)
            {
                Some(dir) => PathBuf::from(dir),
                None => return json!({ "ok": false, "error": transport("missing args.dir") }),
            };
            match plotpin_core::restore_backup(&dir) {
                Ok(receipt) => json!({ "ok": true, "data": receipt }),
                Err(error) => json!({ "ok": false, "error": error }),
            }
        }
        Some("read_asset") => {
            let args = request.get("args").cloned().unwrap_or(Value::Null);
            let dir = match args.get("dir").and_then(Value::as_str) {
                Some(dir) => PathBuf::from(dir),
                None => return json!({ "ok": false, "error": transport("missing args.dir") }),
            };
            let path = match args.get("path").and_then(Value::as_str) {
                Some(path) => path.to_owned(),
                None => return json!({ "ok": false, "error": transport("missing args.path") }),
            };
            match plotpin_core::read_asset(&dir, &path) {
                Ok(payload) => json!({ "ok": true, "data": payload.into_response() }),
                Err(error) => json!({ "ok": false, "error": error }),
            }
        }
        Some("attach_asset") => {
            let args = request.get("args").cloned().unwrap_or(Value::Null);
            let dir = match args.get("dir").and_then(Value::as_str) {
                Some(dir) => PathBuf::from(dir),
                None => return json!({ "ok": false, "error": transport("missing args.dir") }),
            };
            let file_name = match args.get("fileName").and_then(Value::as_str) {
                Some(file_name) => file_name.to_owned(),
                None => return json!({ "ok": false, "error": transport("missing args.fileName") }),
            };
            let data_base64 = match args.get("dataBase64").and_then(Value::as_str) {
                Some(data) => data.to_owned(),
                None => {
                    return json!({ "ok": false, "error": transport("missing args.dataBase64") })
                }
            };
            match plotpin_core::attach_asset(&dir, &file_name, &data_base64) {
                Ok(receipt) => json!({ "ok": true, "data": receipt }),
                Err(error) => json!({ "ok": false, "error": error }),
            }
        }
        other => json!({
            "ok": false,
            "error": transport(&format!("unknown command: {other:?}")),
        }),
    }
}

/// The probe's own failures are not core failures, so they get a distinct kind.
fn transport(detail: &str) -> Value {
    json!({ "kind": "Transport", "detail": detail })
}

/// Run a save that aborts the process at `--crash-at`.
fn crash(args: &[String]) -> io::Result<()> {
    let mut dir: Option<PathBuf> = None;
    let mut json_file: Option<PathBuf> = None;
    let mut crash_at: Option<Op> = None;

    let mut index = 0;
    while index < args.len() {
        let value = args.get(index + 1).cloned().unwrap_or_default();
        match args[index].as_str() {
            "--dir" => dir = Some(PathBuf::from(value)),
            "--json-file" => json_file = Some(PathBuf::from(value)),
            "--crash-at" => {
                crash_at = Op::parse(&value);
                if crash_at.is_none() {
                    return Err(io::Error::other(format!("unknown boundary: {value}")));
                }
            }
            other => return Err(io::Error::other(format!("unknown argument: {other}"))),
        }
        index += 2;
    }

    let dir = dir.ok_or_else(|| io::Error::other("missing --dir"))?;
    let json_file = json_file.ok_or_else(|| io::Error::other("missing --json-file"))?;
    let crash_at = crash_at.ok_or_else(|| io::Error::other("missing --crash-at"))?;

    let json = fs::read_to_string(&json_file)?;

    // Reaching this line means the boundary was never hit; the process must have
    // aborted, so report the miss loudly instead of exiting 0.
    let outcome = save_with_crash(&dir, &json, Some(crash_at));
    Err(io::Error::other(format!(
        "boundary {} was not reached: {outcome:?}",
        crash_at.name()
    )))
}
