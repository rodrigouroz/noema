// factual_cards already restricts f to ready cards.
export const visible =
  "COALESCE(json_extract(f.card, '$.content_type'), 'news') != 'evergreen' AND COALESCE(json_array_length(f.card, '$.facts'), 0) > 0";
