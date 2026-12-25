export const FIND_REPLY_DESCENDANTS_SQL = `
WITH RECURSIVE descendants AS (
  SELECT
    child.id,
    child.source_id,
    child.external_message_id,
    child.reply_to_external_message_id,
    child.text,
    child.published_at,
    child.processing_status,
    child.created_at,
    1 AS depth,
    ARRAY[$4::uuid, child.id]::uuid[] AS visited
  FROM raw_messages child
  WHERE child.source_id = $1::uuid
    AND child.reply_to_external_message_id = $2::text

  UNION ALL

  SELECT
    child.id,
    child.source_id,
    child.external_message_id,
    child.reply_to_external_message_id,
    child.text,
    child.published_at,
    child.processing_status,
    child.created_at,
    d.depth + 1,
    d.visited || child.id
  FROM descendants d
  INNER JOIN raw_messages child
    ON child.source_id = d.source_id
   AND child.reply_to_external_message_id = d.external_message_id
  WHERE d.depth < $5
    AND NOT (child.id = ANY(d.visited))
)
SELECT id
FROM descendants
WHERE processing_status::text = ANY($3::text[])
  AND NOT (id = ANY($7::uuid[]))
ORDER BY published_at ASC, created_at ASC, id ASC
LIMIT $6
`;

export const HAS_REPLY_DESCENDANT_SQL = `
WITH RECURSIVE descendants AS (
  SELECT
    child.id,
    child.source_id,
    child.external_message_id,
    1 AS depth,
    ARRAY[$3::uuid, child.id]::uuid[] AS visited
  FROM raw_messages child
  WHERE child.source_id = $1::uuid
    AND child.reply_to_external_message_id = $2::text

  UNION ALL

  SELECT
    child.id,
    child.source_id,
    child.external_message_id,
    d.depth + 1,
    d.visited || child.id
  FROM descendants d
  INNER JOIN raw_messages child
    ON child.source_id = d.source_id
   AND child.reply_to_external_message_id = d.external_message_id
  WHERE d.depth < $4
    AND NOT (child.id = ANY(d.visited))
)
SELECT id FROM descendants LIMIT 1
`;

export const FIND_MISSING_ANCESTOR_RUNS_SQL = `
SELECT
  msg.id,
  run.reply_context_snapshot AS "replyContextSnapshot"
FROM message_understanding_runs run
INNER JOIN raw_messages msg
  ON msg.id = run.raw_message_id
WHERE run.superseded_at IS NULL
  AND run.reply_context_snapshot @> '{"missingAncestor": true}'::jsonb
  AND NOT (msg.id = ANY($1::uuid[]))
  AND msg.published_at >= $3
ORDER BY msg.published_at ASC, msg.created_at ASC, msg.id ASC
LIMIT $2
`;
