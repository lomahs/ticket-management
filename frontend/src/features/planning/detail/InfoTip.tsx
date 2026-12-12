import type { ReactNode } from 'react';
import { InfoButton } from '../../../shared/ui/InfoButton';

/** The (i) of a Detail plan section: how to read it, under a heading that repeats its label (see InfoButton). */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <InfoButton label={label} className="pm-info" tipClassName="pm-tip">
      <span className="pm-tip-h">{label}</span>
      {children}
    </InfoButton>
  );
}
