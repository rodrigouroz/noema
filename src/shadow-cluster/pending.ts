export const SHADOW_WINDOW_MS = 36 * 3_600_000;
export const MAX_RETRY_ATTEMPTS = 3;

export const shadowWindow = `FROM article_cards c
       JOIN articles a ON a.id = c.article_id
       LEFT JOIN shadow_cluster_members m ON m.article_id = c.article_id
       LEFT JOIN shadow_cluster_state st ON st.article_id = c.article_id
       LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
       WHERE c.status = 'ready'
         AND COALESCE(json_extract(c.card, '$.content_type'), 'news') != 'evergreen'
         AND COALESCE(json_array_length(c.card, '$.facts'), 0) > 0
         AND a.published_at >= ?`;
export const shadowDue = `m.article_id IS NULL
         AND (st.article_id IS NULL
              OR st.status IN ('pending', 'embedded')
              OR (st.status = 'failed'
                  AND st.next_retry_at <= ?
                  AND (st.attempts < ? OR v.article_id IS NOT NULL)))`;
