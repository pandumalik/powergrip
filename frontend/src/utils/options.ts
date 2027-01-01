export interface SelectOption {
  value: string;
  label: string;
}

const isGeneral = (option: SelectOption) => option.value === '' || option.value === 'ALL';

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
