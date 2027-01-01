export interface SelectOption {
  value: string;
  label: string;
}

/** "All clients", "None", "Select an asset…": not a choice among the others, so it stays first. */
const isGeneral = (option: SelectOption) => option.value === '' || option.value === 'ALL';

/** The options of a Select in A to Z order that match the search. `keepOrder` is for lists such as durations. */
export function arrangeOptions(options: SelectOption[], query: string, keepOrder = false): SelectOption[] {
  const ordered = keepOrder
    ? options
    : [...options].sort(
        (a, b) =>
          Number(isGeneral(b)) - Number(isGeneral(a)) || a.label.localeCompare(b.label, undefined, { numeric: true }),
      );
  const wanted = query.trim().toLowerCase();
  return wanted ? ordered.filter((o) => o.label.toLowerCase().includes(wanted)) : ordered;
}
