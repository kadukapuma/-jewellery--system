// Next running number from document_sequences, e.g. 'ITEM' -> 'JW000001'.
// Must run inside a transaction: the row lock keeps two saves from getting the same number.
export async function nextDocumentNumber(conn, code) {
  const [[seq]] = await conn.query(
    'SELECT prefix, next_number, pad_length FROM document_sequences WHERE code = ? FOR UPDATE',
    [code],
  );
  if (!seq) throw new Error(`Missing document sequence "${code}"`);
  await conn.query('UPDATE document_sequences SET next_number = next_number + 1 WHERE code = ?', [code]);
  return seq.prefix + String(seq.next_number).padStart(seq.pad_length, '0');
}

export const ITEM_CODE_PAD = 4;

// Item code for a new item. A code typed by hand is kept; otherwise the category's own running
// number is used (prefix RNG -> RNG-0001, RNG-0002 ...). Categories without a prefix fall back to
// the barcode. Must run inside a transaction: the category row lock keeps two saves apart.
export async function nextItemCode(conn, categoryId, typedCode, barcode) {
  if (typedCode) return typedCode;
  const [[cat]] = await conn.query(
    'SELECT code_prefix, next_item_no FROM categories WHERE id = ? FOR UPDATE',
    [categoryId],
  );
  if (!cat?.code_prefix) return barcode;
  let n = Number(cat.next_item_no) || 1;
  // Skip numbers already taken (typed by hand, or made before the prefix changed back).
  for (;;) {
    const code = `${cat.code_prefix}-${String(n).padStart(ITEM_CODE_PAD, '0')}`;
    const [[taken]] = await conn.query('SELECT 1 AS x FROM items WHERE item_code = ? LIMIT 1', [code]);
    n += 1;
    if (!taken) {
      await conn.query('UPDATE categories SET next_item_no = ? WHERE id = ?', [n, categoryId]);
      return code;
    }
  }
}
