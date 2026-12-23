/// Approximate advance width of a single Unicode scalar relative to `font_size`.
fn char_width_em(ch: char) -> f64 {
    match ch {
        ' ' => 0.28,
        'i' | 'l' | 'I' | '!' | '|' | '.' | ',' | ':' | ';' | '\'' | '`' => 0.30,
        'f' | 'j' | 'r' | 't' | '(' | ')' | '[' | ']' | '-' | '/' => 0.38,
        'm' | 'w' | 'M' | 'W' | '@' | '%' | 'Ж' | 'Ш' | 'Щ' | 'Ю' | 'Ф' | 'ж' | 'ш'
        | 'щ' => 0.86,
        'A'..='Z' | 'А'..='Я' | 'Ё' => 0.68,
        'а'..='я' | 'ё' => 0.60,
        c if c as u32 >= 0x2E80 => 1.0,
        _ => 0.56,
    }
}

pub(crate) fn measure_text_px(text: &str, font_size: f64) -> f64 {
    text.chars().map(char_width_em).sum::<f64>() * font_size
}

pub(crate) fn truncate_line(text: &str, max_width: f64, font_size: f64) -> String {
    if measure_text_px(text, font_size) <= max_width {
        return text.to_owned();
    }

    let ellipsis = "…";
    let budget = (max_width - measure_text_px(ellipsis, font_size)).max(0.0);
    let mut out = String::new();
    let mut used = 0.0;

    for ch in text.chars() {
        let w = char_width_em(ch) * font_size;
        if used + w > budget {
            break;
        }
        out.push(ch);
        used += w;
    }

    let trimmed = out.trim_end();
    if trimmed.is_empty() {
        ellipsis.to_owned()
    } else {
        format!("{trimmed}{ellipsis}")
    }
}

/// Wrap text into visual lines matching CSS `white-space: pre-wrap; overflow-wrap: anywhere`.
pub(crate) fn wrap_text(
    text: &str,
    max_width: f64,
    font_size: f64,
    max_lines: Option<usize>,
) -> Vec<String> {
    if text.is_empty() {
        return Vec::new();
    }

    let max_width = max_width.max(font_size * 2.0);
    let space_w = char_width_em(' ') * font_size;
    let mut lines: Vec<String> = Vec::new();
    let mut truncated = false;

    'paragraphs: for paragraph in text.split('\n') {
        if paragraph.is_empty() {
            lines.push(String::new());
            if let Some(limit) = max_lines
                && lines.len() >= limit
            {
                truncated = true;
                break;
            }
            continue;
        }

        let mut current = String::new();
        let mut current_w = 0.0;

        // Split on spaces, and also allow wrapping after hyphens like CSS word wrapping.
        let mut tokens: Vec<(&str, bool)> = Vec::new();
        for (wi, word) in paragraph.split(' ').enumerate() {
            let mut start = 0;
            let mut first_part = true;
            for (idx, ch) in word.char_indices() {
                if ch == '-' && idx + 1 < word.len() {
                    let end = idx + 1;
                    tokens.push((
                        &word[start..end],
                        wi > 0 && first_part,
                    ));
                    start = end;
                    first_part = false;
                }
            }
            tokens.push((
                &word[start..],
                wi > 0 && first_part,
            ));
        }

        for (word, needs_space) in tokens {
            let word_w = measure_text_px(word, font_size);
            let sep_w = if needs_space { space_w } else { 0.0 };

            if current.is_empty() {
                if word_w <= max_width {
                    current.push_str(word);
                    current_w = word_w;
                } else {
                    for ch in word.chars() {
                        let cw = char_width_em(ch) * font_size;
                        if !current.is_empty() && current_w + cw > max_width {
                            lines.push(std::mem::take(&mut current));
                            current_w = 0.0;
                            if let Some(limit) = max_lines
                                && lines.len() >= limit
                            {
                                truncated = true;
                                break 'paragraphs;
                            }
                        }
                        current.push(ch);
                        current_w += cw;
                    }
                }
            } else if current_w + sep_w + word_w <= max_width {
                if needs_space {
                    current.push(' ');
                }
                current.push_str(word);
                current_w += sep_w + word_w;
            } else {
                lines.push(std::mem::take(&mut current));
                current_w = 0.0;
                if let Some(limit) = max_lines
                    && lines.len() >= limit
                {
                    truncated = true;
                    break 'paragraphs;
                }

                if word_w <= max_width {
                    current.push_str(word);
                    current_w = word_w;
                } else {
                    for ch in word.chars() {
                        let cw = char_width_em(ch) * font_size;
                        if !current.is_empty() && current_w + cw > max_width {
                            lines.push(std::mem::take(&mut current));
                            current_w = 0.0;
                            if let Some(limit) = max_lines
                                && lines.len() >= limit
                            {
                                truncated = true;
                                break 'paragraphs;
                            }
                        }
                        current.push(ch);
                        current_w += cw;
                    }
                }
            }
        }

        lines.push(current);
        if let Some(limit) = max_lines
            && lines.len() >= limit
        {
            truncated = true;
            break;
        }
    }

    if truncated
        && let Some(limit) = max_lines
        && lines.len() == limit
    {
        let total_chars: usize = lines.iter().map(|line| line.len()).sum();
        if total_chars < text.len()
            && let Some(last) = lines.last_mut()
            && !last.ends_with('…')
        {
            *last = truncate_line(
                &format!("{last}…"),
                max_width,
                font_size,
            );
        }
    }

    lines
}
