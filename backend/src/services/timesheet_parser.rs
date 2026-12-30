use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedEntry {
    pub client: String,
    pub activity: String,
    pub duration_raw: String,
    pub duration_minutes: Option<i32>,
    pub status: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ParseError {
    Empty,
    MissingFields { index: usize, missing: String },
}

impl fmt::Display for ParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ParseError::Empty => {
                write!(f, "I could not find a duration such as 2h 30m, 45m or 2j.")
            }
            ParseError::MissingFields { index, missing } => {
                write!(f, "Entry #{index} is missing required field(s): {missing}.")
            }
        }
    }
}

impl std::error::Error for ParseError {}

#[derive(Debug, Default)]
struct PartialEntry {
    client: Option<String>,
    activity: Option<String>,
    duration: Option<String>,
    status: Option<String>,
}

impl PartialEntry {
    fn is_empty(&self) -> bool {
        self.client.is_none()
            && self.activity.is_none()
            && self.duration.is_none()
            && self.status.is_none()
    }

    fn finalize(self, index: usize) -> Result<ParsedEntry, ParseError> {
        let mut missing = Vec::new();
        let client = self.client.filter(|s| !s.is_empty());
        let activity = self.activity.filter(|s| !s.is_empty());
        let duration = self.duration.filter(|s| !s.is_empty());
        let status = self.status.filter(|s| !s.is_empty());

        if client.is_none() {
            missing.push("Client");
        }
        if activity.is_none() {
            missing.push("Activity");
        }
        if duration.is_none() {
            missing.push("Duration");
        }
        if status.is_none() {
            missing.push("Status");
        }

        if !missing.is_empty() {
            return Err(ParseError::MissingFields {
                index,
                missing: missing.join(", "),
            });
        }

        let duration_raw = duration.unwrap();
        let duration_minutes = parse_duration_minutes(&duration_raw);

        Ok(ParsedEntry {
            client: client.unwrap(),
            activity: activity.unwrap(),
            duration_raw,
            duration_minutes,
            status: status.unwrap(),
        })
    }
}

#[derive(Debug, Clone, Copy)]
enum Field {
    Client,
    Activity,
    Duration,
    Status,
}

fn match_field(line: &str) -> Option<(Field, String)> {
    let cleaned = line.trim().trim_start_matches(['-', '*', '•']).trim();

    let (raw_key, raw_val) = cleaned.split_once(':')?;
    let key = raw_key.trim().to_ascii_lowercase();
    let val = raw_val.trim().to_string();

    let field = match key.as_str() {
        "client" | "clients" | "klien" => Field::Client,
        "activity" | "activities" | "task" | "aktivitas" => Field::Activity,
        "duration" | "durasi" | "time" => Field::Duration,
        "status" => Field::Status,
        _ => return None,
    };

    Some((field, val))
}

fn is_separator(line: &str) -> bool {
    line.len() >= 3 && line.chars().all(|c| matches!(c, '-' | '=' | '_'))
}

fn is_duration(line: &str) -> bool {
    parse_duration_minutes(line).is_some()
}

/// Parses one or more timesheet entries from a Telegram message. Each entry either has labels
/// (`Client: ...`) or is just the four values in the same order; one message may mix both.
pub fn parse_timesheet_message(input: &str) -> Result<Vec<ParsedEntry>, ParseError> {
    // Blocks of lines between empty lines; a separator line is a block of its own.
    let mut blocks: Vec<Vec<&str>> = vec![Vec::new()];
    for line in input.lines().map(str::trim) {
        if is_separator(line) {
            blocks.extend([vec![line], Vec::new()]);
        } else if line.is_empty() {
            blocks.push(Vec::new());
        } else if let Some(block) = blocks.last_mut() {
            block.push(line);
        }
    }

    // Neighbouring blocks of the same style belong together. Text without labels after a labelled
    // block continues it, unless it has a duration and so is an entry itself.
    let mut parts: Vec<(bool, Vec<&str>)> = Vec::new();
    for block in blocks.into_iter().filter(|b| !b.is_empty()) {
        let labelled = block.iter().any(|l| match_field(l).is_some());
        let continues = !labelled && !block.iter().any(|l| is_duration(l));
        match parts.last_mut() {
            Some((kind, lines)) if *kind == labelled || (*kind && continues) => {
                lines.push("");
                lines.extend(block);
            }
            _ => parts.push((labelled, block)),
        }
    }

    let mut entries = Vec::new();
    for (labelled, lines) in parts {
        if labelled {
            entries.extend(parse_labelled(&lines, entries.len())?);
        } else if lines.iter().any(|l| is_duration(l)) {
            entries.extend(parse_by_order(&lines, entries.len())?);
        }
        // Anything else is a greeting before the first entry.
    }
    if entries.is_empty() {
        return Err(ParseError::Empty);
    }
    Ok(entries)
}

/// Reads client, activity (one or more lines), duration and status, without labels. The duration
/// is the only line with a recognizable shape, so it marks where each entry is.
fn parse_by_order(lines: &[&str], before: usize) -> Result<Vec<ParsedEntry>, ParseError> {
    let mut items: Vec<(&str, bool)> = Vec::new();
    let mut after_gap = false;
    for line in lines {
        if line.is_empty() || is_separator(line) {
            after_gap = true;
        } else {
            let text = line.trim_start_matches(['-', '*', '•']).trim_start();
            items.push((text, after_gap));
            after_gap = false;
        }
    }

    let mut entries = Vec::new();
    let mut rest = &items[..];
    while !rest.is_empty() {
        let at = rest.iter().position(|(l, _)| is_duration(l));
        let head = &rest[..at.unwrap_or(rest.len())];
        // After an empty line, only a usual status word counts; otherwise it is the next client.
        let status = at
            .and_then(|i| rest.get(i + 1))
            .filter(|(l, gap)| !is_duration(l) && (!gap || is_usual_status(l)));
        let activity: Vec<&str> = head.iter().skip(1).map(|(l, _)| *l).collect();
        let entry = PartialEntry {
            client: head.first().map(|(l, _)| l.to_string()),
            activity: Some(activity.join(" ")),
            duration: at.map(|i| rest[i].0.to_string()),
            status: status.map(|(l, _)| l.to_string()),
        };
        entries.push(entry.finalize(before + entries.len() + 1)?);
        rest = at.and_then(|i| rest.get(i + 2..)).unwrap_or_default();
    }
    Ok(entries)
}

fn is_usual_status(line: &str) -> bool {
    let line = line.to_lowercase();
    [
        "done",
        "selesai",
        "follow",
        "pending",
        "progress",
        "on progress",
        "ongoing",
    ]
    .iter()
    .any(|word| line.starts_with(word))
}

fn parse_labelled(lines: &[&str], before: usize) -> Result<Vec<ParsedEntry>, ParseError> {
    let mut partials: Vec<PartialEntry> = Vec::new();
    let mut current = PartialEntry::default();
    let mut last_field: Option<Field> = None;

    for &trimmed in lines {
        if trimmed.is_empty() {
            continue;
        }
        if is_separator(trimmed) {
            if !current.is_empty() {
                partials.push(current);
                current = PartialEntry::default();
                last_field = None;
            }
            continue;
        }

        if let Some((field, value)) = match_field(trimmed) {
            if matches!(field, Field::Client) && current.client.is_some() {
                partials.push(current);
                current = PartialEntry::default();
            }

            match field {
                Field::Client => current.client = Some(value),
                Field::Activity => current.activity = Some(value),
                Field::Duration => current.duration = Some(value),
                Field::Status => current.status = Some(value),
            }
            last_field = Some(field);
        } else if let Some(field) = last_field {
            let target = match field {
                Field::Client => &mut current.client,
                Field::Activity => &mut current.activity,
                Field::Duration => &mut current.duration,
                Field::Status => &mut current.status,
            };
            if let Some(existing) = target {
                if !existing.is_empty() {
                    existing.push(' ');
                }
                existing.push_str(trimmed);
            } else {
                *target = Some(trimmed.to_string());
            }
        }
    }

    if !current.is_empty() {
        partials.push(current);
    }

    partials
        .into_iter()
        .enumerate()
        .map(|(i, p)| p.finalize(before + i + 1))
        .collect()
}

/// Parses human-readable durations into total minutes (`2h 30m`, `1.5h`, `45m`, `01:30`, `2 jam 15 menit`).
pub fn parse_duration_minutes(raw: &str) -> Option<i32> {
    let s = raw.trim().to_ascii_lowercase();
    if s.is_empty() {
        return None;
    }

    if let Some((h_str, m_str)) = s.split_once(':') {
        if let (Ok(h), Ok(m)) = (h_str.trim().parse::<i32>(), m_str.trim().parse::<i32>()) {
            if h >= 0 && (0..60).contains(&m) {
                let total = h.saturating_mul(60).saturating_add(m);
                return if total > 0 { Some(total) } else { None };
            }
        }
    }

    let mut chars = s.chars().peekable();
    let mut total_minutes: f64 = 0.0;
    let mut matched_any = false;

    while let Some(&ch) = chars.peek() {
        if ch.is_ascii_digit() || ch == '.' || ch == ',' {
            let mut num_str = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_ascii_digit() || c == '.' || c == ',' {
                    num_str.push(if c == ',' { '.' } else { c });
                    chars.next();
                } else {
                    break;
                }
            }

            while let Some(&c) = chars.peek() {
                if c.is_whitespace() {
                    chars.next();
                } else {
                    break;
                }
            }

            let mut unit = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_ascii_alphabetic() {
                    unit.push(c);
                    chars.next();
                } else {
                    break;
                }
            }

            let val: f64 = match num_str.parse() {
                Ok(v) if v >= 0.0 => v,
                _ => return None,
            };

            match unit.as_str() {
                "h" | "hr" | "hrs" | "hour" | "hours" | "jam" | "j" => {
                    total_minutes += val * 60.0;
                    matched_any = true;
                }
                "m" | "min" | "mins" | "minute" | "minutes" | "menit" => {
                    total_minutes += val;
                    matched_any = true;
                }
                _ => return None,
            }
        } else if ch.is_whitespace() || ch == '+' || ch == '&' {
            chars.next();
        } else {
            let mut word = String::new();
            while let Some(&c) = chars.peek() {
                if c.is_ascii_alphabetic() {
                    word.push(c);
                    chars.next();
                } else {
                    break;
                }
            }
            if word != "and" && word != "dan" {
                return None;
            }
        }
    }

    if matched_any && total_minutes > 0.0 {
        Some(total_minutes.round() as i32)
    } else {
        None
    }
}

pub fn format_minutes(minutes: i64) -> String {
    let h = minutes / 60;
    let m = minutes % 60;
    match (h, m) {
        (0, m) => format!("{m}m"),
        (h, 0) => format!("{h}h"),
        (h, m) => format!("{h}h {m}m"),
    }
}

// The hint comes first: people copy the template, and text after it would end up in the status.
pub const TEMPLATE_TEXT: &str = "\
(The labels are optional if you keep this order. Put an empty line between entries.)

Client: {client name}
Activity: {detail of activity}
Duration: {e.g. 2h 30m}
Status: {Done / Followup / Pending}";

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_entry() {
        let msg = "\
Client: Acme Corp
Activity: Fix checkout webhook bug
Duration: 2h 30m
Status: Done";

        let entries = parse_timesheet_message(msg).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].client, "Acme Corp");
        assert_eq!(entries[0].activity, "Fix checkout webhook bug");
        assert_eq!(entries[0].duration_raw, "2h 30m");
        assert_eq!(entries[0].duration_minutes, Some(150));
        assert_eq!(entries[0].status, "Done");
    }

    #[test]
    fn parses_multiple_entries_in_one_message() {
        let msg = "\
Client: Alpha Ltd
Activity: API design
Duration: 1.5h
Status: Done

Client: Beta Inc
Activity: Client meeting and follow up notes
Duration: 45m
Status: Followup";

        let entries = parse_timesheet_message(msg).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].duration_minutes, Some(90));
        assert_eq!(entries[1].client, "Beta Inc");
        assert_eq!(entries[1].duration_minutes, Some(45));
        assert_eq!(entries[1].status, "Followup");
    }

    #[test]
    fn parses_multiline_activity_and_indonesian_units() {
        let msg = "\
client: PT Nusantara
activity: Migrate database
and verify staging endpoints
duration: 2 jam 15 menit
status: Pending";

        let entries = parse_timesheet_message(msg).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(
            entries[0].activity,
            "Migrate database and verify staging endpoints"
        );
        assert_eq!(entries[0].duration_minutes, Some(135));
    }

    #[test]
    fn parses_hh_mm_duration() {
        assert_eq!(parse_duration_minutes("01:45"), Some(105));
        assert_eq!(parse_duration_minutes("2:00"), Some(120));
        assert_eq!(parse_duration_minutes("1h30m"), Some(90));
        assert_eq!(parse_duration_minutes("half day"), None);
    }

    #[test]
    fn rejects_missing_fields() {
        let msg = "\
Client: Acme
Activity: Quick call";

        let err = parse_timesheet_message(msg).unwrap_err();
        assert_eq!(
            err,
            ParseError::MissingFields {
                index: 1,
                missing: "Duration, Status".to_string()
            }
        );
    }

    fn short(msg: &str) -> Vec<[String; 4]> {
        parse_timesheet_message(msg)
            .unwrap()
            .into_iter()
            .map(|e| [e.client, e.activity, e.duration_raw, e.status])
            .collect()
    }

    #[test]
    fn parses_values_in_order_without_labels() {
        let bjtm = ["BJTM", "Check log, check ELK", "2j", "done"];
        assert_eq!(short("BJTM\nCheck log, check ELK\n2j\ndone"), [bjtm]);
        assert_eq!(short("BJTM\n\nCheck log, check ELK\n\n2j\n\ndone"), [bjtm]);

        let two = [
            bjtm,
            ["BNI", "Deploy API and test it", "1:30", "waiting for UAT"],
        ];
        let bni = "BNI\nDeploy API\nand test it\n1:30\nwaiting for UAT";
        for between in ["\n", "\n\n", "\n---\n"] {
            let msg = format!("BJTM\nCheck log, check ELK\n2j\ndone{between}{bni}");
            assert_eq!(short(&msg), two, "{between:?}");
        }
        // Mixed styles in one message, in both orders.
        let labelled = "Client: BJTM\nActivity: Check log, check ELK\nDuration: 2j\nStatus: done";
        assert_eq!(short(&format!("{labelled}\n\n{bni}")), two);
        assert_eq!(short(&format!("{bni}\n\n{labelled}")), [two[1], two[0]]);
        // A copied template still works.
        assert_eq!(short(&format!("{TEMPLATE_TEXT}\n\n{bni}")).len(), 2);
    }

    #[test]
    fn reports_what_is_missing_without_labels() {
        let missing = |msg: &str| match parse_timesheet_message(msg) {
            Err(ParseError::MissingFields { index, missing }) => (index, missing),
            other => panic!("{msg}: {other:?}"),
        };
        assert_eq!(missing("BJTM\nCheck log\n2j"), (1, "Status".into()));
        assert_eq!(missing("BJTM\n2j\ndone"), (1, "Activity".into()));
        assert_eq!(
            missing("BJTM\nCheck log\n2j\n\nBNI\nDeploy\n1h\ndone"),
            (1, "Status".into()),
            "the next client is not taken as the status"
        );
        assert_eq!(
            missing("BJTM\nCheck log\n2j\ndone\n\nBNI\nDeploy"),
            (2, "Duration, Status".into())
        );
        for chat in ["thanks!", "BJTM\nCheck log\nlong\ndone", ""] {
            assert_eq!(parse_timesheet_message(chat), Err(ParseError::Empty));
        }
    }
}
