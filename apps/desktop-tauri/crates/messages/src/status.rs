//! What the app shows its person about their own Messages: a masked account and
//! the Mac's name. Never a whole number or a path.

/// `P:+15550104410` is shown as `+1 ••• 4410`, `E:ada@example.com` as `a••@example.com`.
pub fn mask_account(login: &str) -> Option<String> {
    let kind = login
        .get(..2)
        .filter(|kind| kind.eq_ignore_ascii_case("P:") || kind.eq_ignore_ascii_case("E:"));
    let value = login[kind.map_or(0, str::len)..].trim();
    if let Some((user, rest)) = value.split_once('@') {
        let domain = rest.split('@').next().filter(|domain| !domain.is_empty())?;
        return Some(format!("{}••@{domain}", user.chars().next()?));
    }
    let digits: String = value.chars().filter(char::is_ascii_digit).collect();
    let last = digits.get(digits.len().checked_sub(4)?..)?;
    let country = match digits.len().checked_sub(10) {
        Some(length) if length > 0 && value.starts_with('+') => format!("+{} ", &digits[..length]),
        _ => String::new(),
    };
    Some(format!("{country}••• {last}"))
}

/// `Sams-MacBook-Pro.local` as its owner reads it: `Sams MacBook Pro`.
pub fn machine_label(host: &str) -> Option<String> {
    let bare = match host
        .len()
        .checked_sub(6)
        .and_then(|at| host.split_at_checked(at))
    {
        Some((name, end)) if end.eq_ignore_ascii_case(".local") => name,
        _ => host,
    };
    let words: Vec<&str> = bare
        .split(|c: char| c == '-' || c == '_' || c.is_whitespace())
        .filter(|word| !word.is_empty())
        .collect();
    let name = words.join(" ");
    (!name.is_empty()).then(|| name.chars().take(60).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_account_is_never_shown_whole() {
        let masked = |login| mask_account(login);
        assert_eq!(masked("P:+15550104410").as_deref(), Some("+1 ••• 4410"));
        assert_eq!(
            masked("e:ada@example.com").as_deref(),
            Some("a••@example.com")
        );
        assert_eq!(masked("5550104410").as_deref(), Some("••• 4410"));
        assert_eq!(masked("P:123"), None);
        assert_eq!(masked("E:@example.com"), None);
        assert_eq!(masked("é"), None);
        assert_eq!(masked(""), None);
    }

    #[test]
    fn a_mac_is_named_as_its_owner_reads_it() {
        assert_eq!(
            machine_label("Sams-MacBook-Pro.local").as_deref(),
            Some("Sams MacBook Pro")
        );
        assert_eq!(
            machine_label("studio__2.LOCAL").as_deref(),
            Some("studio 2")
        );
        assert_eq!(machine_label("-.local"), None);
        assert_eq!(machine_label(&"a".repeat(80)).unwrap().len(), 60);
    }
}
