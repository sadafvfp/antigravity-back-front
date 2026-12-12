/** Vertical scroll inside the table when more than ten rows are shown on the page. */
export const TABLE_BODY_MAX_VISIBLE_ROWS = 10

/** History page: taller viewport before inner vertical scroll. */
export const HISTORY_TABLE_BODY_MAX_VISIBLE_ROWS = 18

export function tableScrollClassName(
  rowCount: number,
  maxVisibleRows: number = TABLE_BODY_MAX_VISIBLE_ROWS,
): string {
  if (rowCount <= maxVisibleRows) {
    return 'table-scroll'
  }
  if (maxVisibleRows === HISTORY_TABLE_BODY_MAX_VISIBLE_ROWS) {
    return 'table-scroll table-scroll--limited-y table-scroll--limited-y-history'
  }
  return 'table-scroll table-scroll--limited-y'
}

export function historyTableScrollClassName(rowCount: number): string {
  return tableScrollClassName(rowCount, HISTORY_TABLE_BODY_MAX_VISIBLE_ROWS)
}
