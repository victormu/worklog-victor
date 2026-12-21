use crate::store::{Client, Entry};
use chrono::{Duration, NaiveDate};
use serde::Serialize;

#[derive(Serialize, Debug)]
pub struct Line {
    pub description: String,
    pub start: NaiveDate,
    pub end: NaiveDate,
    pub hours_worked: f64,
    pub hours_billed: f64,
    pub rate: f64,
    pub amount: f64,
}

#[derive(Serialize, Debug)]
pub struct Invoice {
    pub period: u32,
    pub number: String,
    pub start: NaiveDate,
    pub end: NaiveDate,
    pub date: NaiveDate,
    pub due: NaiveDate,
    pub lines: Vec<Line>,
    pub hours_worked: f64,
    pub total: f64,
    pub entries: Vec<Entry>,
}

fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0
}

fn period_days(client: &Client) -> i64 {
    if client.period_days == 7 {
        7
    } else {
        14
    }
}

/// 1-based index of the period that contains `today` (1 if before the anchor).
pub fn period_for(client: &Client, today: NaiveDate) -> u32 {
    let days = (today - client.anchor).num_days();
    if days < 0 {
        1
    } else {
        (days / period_days(client)) as u32 + 1
    }
}

fn hours_between(entries: &[&Entry], from: NaiveDate, to_excl: NaiveDate) -> f64 {
    let secs: i64 = entries
        .iter()
        .filter(|e| e.date >= from && e.date < to_excl)
        .map(|e| e.seconds)
        .sum();
    round2(secs as f64 / 3600.0)
}

pub fn build(client: &Client, entries: &[Entry], period: u32) -> Invoice {
    let period = period.max(1);
    let len = period_days(client);
    let start = client.anchor + Duration::days((period as i64 - 1) * len);
    let end = start + Duration::days(len - 1);
    let mine: Vec<&Entry> = entries.iter().filter(|e| e.client_id == client.id).collect();

    let lines: Vec<Line> = (0..len / 7)
        .map(|w| {
            let ws = start + Duration::days(w * 7);
            let we = ws + Duration::days(6);
            let worked = hours_between(&mine, ws, ws + Duration::days(7));
            let billed = worked.max(client.weekly_min);
            Line {
                description: format!(
                    "{}, {} to {}",
                    client.description,
                    ws.format("%b %-d"),
                    we.format("%b %-d, %Y")
                ),
                start: ws,
                end: we,
                hours_worked: worked,
                hours_billed: billed,
                rate: client.rate,
                amount: round2(billed * client.rate),
            }
        })
        .collect();

    let mut period_entries: Vec<Entry> = mine
        .into_iter()
        .filter(|e| e.date >= start && e.date <= end)
        .cloned()
        .collect();
    period_entries.sort_by_key(|e| e.date);

    let date = end + Duration::days(1);
    Invoice {
        period,
        number: format!(
            "{}{:03}",
            client.prefix,
            client.first_invoice_number + period - 1
        ),
        start,
        end,
        date,
        due: date + Duration::days(client.due_days),
        hours_worked: round2(lines.iter().map(|l| l.hours_worked).sum()),
        total: round2(lines.iter().map(|l| l.amount).sum()),
        lines,
        entries: period_entries,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    fn client() -> Client {
        Client {
            id: "c1".into(),
            name: "Actura".into(),
            rate: 17.0,
            weekly_min: 20.0,
            period_days: 14,
            anchor: d(2026, 12, 14),
            first_invoice_number: 2,
            prefix: "VH-".into(),
            due_days: 2,
            description: "Web design and development".into(),
            ..Client::default()
        }
    }

    fn entry(day: u32, hours: i64, client_id: &str) -> Entry {
        Entry {
            id: format!("e{day}{client_id}"),
            client_id: client_id.into(),
            date: d(2026, 12, day),
            seconds: hours * 3600,
            notes: String::new(),
        }
    }

    #[test]
    fn matches_spreadsheet_invoice_vh_002() {
        let entries = vec![
            entry(14, 3, "c1"),
            entry(15, 2, "c1"),
            entry(16, 5, "c1"),
            entry(17, 6, "c1"),
            entry(18, 2, "c1"),
            entry(18, 9, "other"), // other client must not count
        ];
        let inv = build(&client(), &entries, 1);
        assert_eq!(inv.number, "VH-002");
        assert_eq!(inv.start, d(2026, 12, 14));
        assert_eq!(inv.end, d(2026, 12, 27));
        assert_eq!(inv.date, d(2026, 12, 28));
        assert_eq!(inv.due, d(2026, 12, 30));
        assert_eq!(inv.lines.len(), 2);
        assert_eq!(
            inv.lines[0].description,
            "Web design and development, Dec 14 to Dec 20, 2026"
        );
        assert_eq!(inv.lines[0].hours_worked, 18.0);
        assert_eq!(inv.lines[0].hours_billed, 20.0);
        assert_eq!(inv.lines[0].amount, 340.0);
        assert_eq!(inv.lines[1].hours_worked, 0.0);
        assert_eq!(inv.lines[1].amount, 340.0);
        assert_eq!(inv.total, 680.0);
        assert_eq!(inv.entries.len(), 5);
    }

    #[test]
    fn hours_above_minimum_are_billed_in_full() {
        let entries = vec![Entry { seconds: 25 * 3600 + 1800, ..entry(15, 0, "c1") }];
        let inv = build(&client(), &entries, 1);
        assert_eq!(inv.lines[0].hours_billed, 25.5);
        assert_eq!(inv.lines[0].amount, 433.5);
    }

    #[test]
    fn period_index_from_today() {
        let c = client();
        assert_eq!(period_for(&c, d(2026, 12, 1)), 1);
        assert_eq!(period_for(&c, d(2026, 12, 20)), 1);
        assert_eq!(period_for(&c, d(2026, 12, 28)), 2);
        let inv = build(&c, &[], 2);
        assert_eq!(inv.number, "VH-003");
        assert_eq!(inv.start, d(2026, 12, 28));
    }

    #[test]
    fn weekly_period_has_one_line() {
        let c = Client { period_days: 7, ..client() };
        let inv = build(&c, &[], 3);
        assert_eq!(inv.lines.len(), 1);
        assert_eq!(inv.start, d(2026, 12, 28));
    }
}
