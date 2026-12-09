import { useId, useState } from 'react';
import { ApiError, errorMessage } from '../../../shared/api/errors';

/**
 * The errors of a form: a server error on a field, or a field left empty, marks that field (`aria-invalid`, red border) and its
 * text is tied to the field (`aria-describedby`); anything else, an error on a field not on screen included, is one line for the
 * whole form.
 */
export function useFieldErrors() {
  const base = useId();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [general, setGeneral] = useState<string | null>(null);
  const idOf = (name: string) => `${base}-${name}`;
  return {
    general,
    /** Names the empty required fields (label by field) and returns whether there were none. */
    require(required: [field: string, label: string, filled: boolean][]) {
      const empty = required.filter(([, , filled]) => !filled);
      setFields(Object.fromEntries(empty.map(([f]) => [f, ''])));
      setGeneral(empty.length ? `Fill in ${empty.map(([, l]) => l).join(', ')}` : null);
      return empty.length === 0;
    },
    /** `shown`: the fields on screen; an error on another field is shown for the whole form, so it is never lost. */
    fail(e: unknown, shown: string[]) {
      const onFields = e instanceof ApiError ? e.errors.filter((x) => x.field && shown.includes(x.field)) : [];
      setFields(Object.fromEntries(onFields.map((x) => [x.field as string, x.message])));
      setGeneral(onFields.length ? null : errorMessage(e));
    },
    /** The props that mark a field. */
    props(name: string): { 'aria-invalid'?: boolean; 'aria-describedby'?: string } {
      if (!(name in fields)) return {};
      return fields[name] ? { 'aria-invalid': true, 'aria-describedby': idOf(name) } : { 'aria-invalid': true };
    },
    /** The text under a field, when the server gave one. */
    text(name: string) {
      return fields[name] ? <span id={idOf(name)} className="dv-error">{fields[name]}</span> : null;
    },
  };
}
