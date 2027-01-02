/** One pasted cell: quoted only when a tab, a line break or a quote would split it. */
const cell = (v: string | number) => (/["\t\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/** Rows as Excel reads them from the clipboard: tabs between cells, a line per row. */
export const excelText = (rows: (string | number)[][]) => rows.map((r) => r.map(cell).join('\t')).join('\r\n');

/** Puts text on the clipboard. Browsers offer `navigator.clipboard` only on https and localhost, so http uses the old copy command. */
export async function copyText(text: string) {
  // The DOM types say it is always there; on plain http it is not.
  const clipboard = navigator.clipboard as Clipboard | undefined;
  if (clipboard) return clipboard.writeText(text);
  const back = document.activeElement;
  const area = document.createElement('textarea');
  area.value = text;
  area.readOnly = true;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (back instanceof HTMLElement) back.focus();
  if (!copied) throw new Error('The browser did not allow the copy.');
}
