use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use rust_xlsxwriter::{Color, Format, FormatAlign, FormatBorder, Workbook, XlsxError};

use crate::models::{TelegramProfile, TimesheetEntry};

/// Builds a styled two-sheet Excel workbook (`Timesheet` and `Summary`) in memory.
pub fn build_workbook_bytes(
    entries: &[TimesheetEntry],
    missing: &[TelegramProfile],
    period_label: &str,
) -> Result<Vec<u8>, XlsxError> {
    let mut workbook = Workbook::new();

    let header_fmt = Format::new()
        .set_bold()
        .set_font_color(Color::White)
        .set_background_color(Color::RGB(0x1E293B))
        .set_align(FormatAlign::Center)
        .set_align(FormatAlign::VerticalCenter)
        .set_border(FormatBorder::Thin);

    let cell_fmt = Format::new()
        .set_align(FormatAlign::Top)
        .set_border(FormatBorder::Thin);

    let wrap_fmt = Format::new()
        .set_text_wrap()
        .set_align(FormatAlign::Top)
        .set_border(FormatBorder::Thin);

    let num_fmt = Format::new()
        .set_num_format("0.00")
        .set_align(FormatAlign::Right)
        .set_align(FormatAlign::Top)
        .set_border(FormatBorder::Thin);

    let total_label_fmt = Format::new()
        .set_bold()
        .set_background_color(Color::RGB(0xF1F5F9))
        .set_border(FormatBorder::Thin);

    let total_num_fmt = Format::new()
        .set_bold()
        .set_num_format("0.00")
        .set_background_color(Color::RGB(0xF1F5F9))
        .set_align(FormatAlign::Right)
        .set_border(FormatBorder::Thin);

    let title_fmt = Format::new().set_bold().set_font_size(13);

    let sheet = workbook.add_worksheet();
    sheet.set_name("Timesheet")?;
    sheet.set_freeze_panes(1, 0)?;

    let headers = [
        "Date",
        "Employee",
        "Username",
        "Client",
        "Activity",
        "Duration",
        "Hours",
        "Status",
        "Logged At (UTC)",
    ];

    sheet.set_row_height(0, 24)?;
    for (col, title) in headers.iter().enumerate() {
        sheet.write_string_with_format(0, col as u16, *title, &header_fmt)?;
    }

    for (idx, entry) in entries.iter().enumerate() {
        let row = (idx + 1) as u32;
        let date_str = entry.work_date.format("%Y-%m-%d").to_string();
        sheet.write_string_with_format(row, 0, &date_str, &cell_fmt)?;
        sheet.write_string_with_format(row, 1, &entry.employee_name, &cell_fmt)?;
        let uname = entry
            .employee_username
            .as_deref()
            .map(|u| format!("@{u}"))
            .unwrap_or_default();
        sheet.write_string_with_format(row, 2, &uname, &cell_fmt)?;
        sheet.write_string_with_format(row, 3, &entry.client_name, &cell_fmt)?;
        sheet.write_string_with_format(row, 4, &entry.activity, &wrap_fmt)?;
        sheet.write_string_with_format(row, 5, &entry.duration_raw, &cell_fmt)?;

        if let Some(mins) = entry.duration_minutes {
            sheet.write_number_with_format(row, 6, (mins as f64) / 60.0, &num_fmt)?;
        } else {
            sheet.write_string_with_format(row, 6, "", &cell_fmt)?;
        }

        sheet.write_string_with_format(row, 7, &entry.status, &cell_fmt)?;
        sheet.write_string_with_format(row, 8, entry.created_at.to_rfc3339(), &cell_fmt)?;
    }

    let total_row = (entries.len() + 1) as u32;
    sheet.write_string_with_format(total_row, 5, "Total Hours", &total_label_fmt)?;
    if entries.is_empty() {
        sheet.write_number_with_format(total_row, 6, 0.0, &total_num_fmt)?;
    } else {
        let formula = format!("=SUM(G2:G{})", entries.len() + 1);
        sheet.write_formula_with_format(total_row, 6, formula.as_str(), &total_num_fmt)?;
    }

    if !entries.is_empty() {
        sheet.autofilter(0, 0, entries.len() as u32, (headers.len() - 1) as u16)?;
    }

    let widths = [12.0, 22.0, 16.0, 22.0, 48.0, 14.0, 10.0, 15.0, 24.0];
    for (col, w) in widths.iter().enumerate() {
        sheet.set_column_width(col as u16, *w)?;
    }

    let summary = workbook.add_worksheet();
    summary.set_name("Summary")?;

    summary.write_string_with_format(
        0,
        0,
        format!("Timesheet Summary — {period_label}"),
        &title_fmt,
    )?;

    let sum_headers = ["Employee", "Entries", "Total Hours", "Clients"];
    summary.set_row_height(2, 22)?;
    for (col, title) in sum_headers.iter().enumerate() {
        summary.write_string_with_format(2, col as u16, *title, &header_fmt)?;
    }

    #[derive(Default)]
    struct EmpAgg<'a> {
        count: usize,
        minutes: i64,
        clients: BTreeSet<&'a str>,
    }

    let mut by_emp: BTreeMap<&str, EmpAgg> = BTreeMap::new();
    for entry in entries {
        let agg = by_emp.entry(&entry.employee_name).or_default();
        agg.count += 1;
        agg.minutes += i64::from(entry.duration_minutes.unwrap_or(0));
        agg.clients.insert(&entry.client_name);
    }

    let mut row: u32 = 3;
    for (name, agg) in &by_emp {
        summary.write_string_with_format(row, 0, *name, &cell_fmt)?;
        summary.write_number_with_format(row, 1, agg.count as f64, &cell_fmt)?;
        summary.write_number_with_format(row, 2, (agg.minutes as f64) / 60.0, &num_fmt)?;
        let clients_joined = agg.clients.iter().copied().collect::<Vec<_>>().join(", ");
        summary.write_string_with_format(row, 3, &clients_joined, &wrap_fmt)?;
        row += 1;
    }

    if !missing.is_empty() {
        row += 2;
        summary.write_string_with_format(row, 0, "No Submission Logged", &title_fmt)?;
        row += 1;
        summary.write_string_with_format(row, 0, "Employee", &header_fmt)?;
        summary.write_string_with_format(row, 1, "Telegram ID", &header_fmt)?;
        row += 1;
        for emp in missing {
            summary.write_string_with_format(row, 0, emp.display_name(), &cell_fmt)?;
            summary.write_string_with_format(row, 1, emp.telegram_id.to_string(), &cell_fmt)?;
            row += 1;
        }
    }

    summary.set_column_width(0, 26.0)?;
    summary.set_column_width(1, 14.0)?;
    summary.set_column_width(2, 14.0)?;
    summary.set_column_width(3, 42.0)?;

    workbook.save_to_buffer()
}

pub fn write_daily_export(
    export_dir: &Path,
    date: NaiveDate,
    entries: &[TimesheetEntry],
    missing: &[TelegramProfile],
) -> Result<PathBuf, String> {
    fs::create_dir_all(export_dir).map_err(|e| {
        format!(
            "Failed to create export directory {}: {e}",
            export_dir.display()
        )
    })?;

    let date_str = date.format("%Y-%m-%d").to_string();
    let bytes = build_workbook_bytes(entries, missing, &date_str).map_err(|e| e.to_string())?;
    let path = export_dir.join(format!("timesheet-{date_str}.xlsx"));
    fs::write(&path, bytes)
        .map_err(|e| format!("Failed to write Excel export to {}: {e}", path.display()))?;
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;

    #[test]
    fn builds_valid_xlsx_bytes() {
        let entries = vec![TimesheetEntry {
            id: 1,
            telegram_id: Some(1001),
            employee_id: None,
            employee_name: "Alice Doe".into(),
            employee_username: Some("alice".into()),
            work_date: NaiveDate::from_ymd_opt(2026, 12, 18).unwrap(),
            client_name: "Acme Corp".into(),
            activity: "Build PowerGrip TimeBot integration".into(),
            duration_raw: "2h 30m".into(),
            duration_minutes: Some(150),
            status: "Done".into(),
            created_at: Utc::now(),
        }];

        let bytes = build_workbook_bytes(&entries, &[], "2026-12-18").unwrap();
        assert!(bytes.len() > 500);
        assert_eq!(&bytes[0..2], b"PK");
    }
}
