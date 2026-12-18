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
            ParseError::Empty => write!(f, "No timesheet fields found in your message."),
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
    let cleaned = line
        .trim()
        .trim_start_matches(|c| c == '-' || c == '*' || c == '•')
        .trim();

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

/// Parses one or more timesheet entries from a Telegram message.
pub fn parse_timesheet_message(input: &str) -> Result<Vec<ParsedEntry>, ParseError> {
    let mut partials: Vec<PartialEntry> = Vec::new();
    let mut current = PartialEntry::default();
    let mut last_field: Option<Field> = None;

    for raw_line in input.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().all(|c| c == '-' || c == '=' || c == '_') && trimmed.len() >= 3 {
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

    if partials.is_empty() {
        return Err(ParseError::Empty);
    }

    partials
        .into_iter()
        .enumerate()
        .map(|(i, p)| p.finalize(i + 1))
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

pub const TEMPLATE_TEXT: &str = "\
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
}
