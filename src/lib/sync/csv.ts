export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let current: string[] = [];
  let field = "";
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(input);

  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    const next = input[i + 1];
    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
      continue;
    }
    if (char === delimiter) {
      current.push(field.trim());
      field = "";
      continue;
    }
    if (char === "\n") {
      current.push(field.trim());
      if (current.some((value) => value.length > 0)) rows.push(current);
      current = [];
      field = "";
      continue;
    }
    if (char !== "\r") field += char;
  }
  current.push(field.trim());
  if (current.some((value) => value.length > 0)) rows.push(current);
  return rows;
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const commas = (firstLine.match(/,/g) ?? []).length;
  const semis = (firstLine.match(/;/g) ?? []).length;
  return semis > commas ? ";" : ",";
}

export function rowsToObjects(rows: string[][]): Record<string, string>[] {
  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.trim());
  return rows.slice(1).map((row) => {
    const record: Record<string, string> = {};
    headers.forEach((header, index) => {
      record[header] = row[index] ?? "";
    });
    return record;
  });
}

export function findField(
  record: Record<string, string>,
  candidates: string[],
): string {
  const entries = Object.entries(record);
  for (const candidate of candidates) {
    const match = entries.find(
      ([key]) => key.trim().toLowerCase() === candidate.toLowerCase(),
    );
    if (match) return match[1];
  }
  for (const candidate of candidates) {
    const match = entries.find(([key]) =>
      key.trim().toLowerCase().includes(candidate.toLowerCase()),
    );
    if (match) return match[1];
  }
  return "";
}
