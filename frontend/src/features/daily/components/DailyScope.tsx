import { createContext, useContext } from 'react';
import type { Member, Schemas } from '../../../shared/api/types';
import { memberLabel } from '../../../shared/format/labels';

export const DailyScope = createContext<{
  people: Record<string, Member>;
  owners?: Map<string, Schemas['ReportGroupMember']>;
  today: string;
}>({ people: {}, today: '' });

export function OwnerTag({ epic }: { epic: string | null }) {
  const { owners } = useContext(DailyScope);
  const owner = epic && owners?.get(epic);
  return owner ? <span className="do-tag" title={memberLabel(owner)}>{owner.prefix || owner.key}</span> : null;
}
