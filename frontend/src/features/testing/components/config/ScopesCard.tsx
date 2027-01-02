import { Button } from '../../../../shared/ds';
import { ConfigCard } from './ConfigCard';
import { moveItem, RowMoves } from '../../../../shared/ui/RowMoves';
import { TextCell, WordsField } from './fields';

interface GroupJson { key: string; label: string; match?: string[]; excluded?: boolean; [other: string]: unknown }
interface ScopeGroupsJson { groups: GroupJson[]; fallback: { key: string; label: string; [other: string]: unknown }; [other: string]: unknown }

export function ScopesCard({ json, editable }: { json: string; editable: boolean }) {
  return (
    <ConfigCard<ScopeGroupsJson> name="scope_groups" title="Scope groups" json={json} editable={editable}
      sub="Who a case is for, from its Scope (担当者) cell. An excluded group is not counted; a scope no word matches goes to the fallback, which is never counted.">
      {(d, edit) => (
        <div style={{ overflowX: 'auto' }}>
          <table className="tc-table tc-form">
            <thead><tr><th>Key</th><th>Label</th><th>Words in the cell</th><th className="tc-flag">Excluded</th><th><span className="sr-only">Order</span></th></tr></thead>
            <tbody>
              {d.groups.map((g, i) => (
                <tr key={i}>
                  <td><TextCell label={`Key of ${g.key}`} mono value={g.key} onChange={(v) => edit((x) => { x.groups[i].key = v; })} /></td>
                  <td><TextCell label={`Label of ${g.key}`} value={g.label} onChange={(v) => edit((x) => { x.groups[i].label = v; })} /></td>
                  <td><WordsField label={`Words of ${g.key}`} wide words={g.match ?? []} onChange={(w) => edit((x) => { x.groups[i].match = w; })} /></td>
                  <td className="tc-flag">
                    <input type="checkbox" aria-label={`Excluded for ${g.key}`} checked={!!g.excluded}
                      onChange={(e) => edit((x) => { if (e.target.checked) x.groups[i].excluded = true; else delete x.groups[i].excluded; })} />
                  </td>
                  <td><RowMoves name={g.key || 'group'} i={i} count={d.groups.length} move={(a, b) => edit((x) => moveItem(x.groups, a, b))} remove={() => edit((x) => { x.groups.splice(i, 1); })} /></td>
                </tr>
              ))}
              <tr>
                <td><TextCell label="Key of the fallback" mono value={d.fallback.key} onChange={(v) => edit((x) => { x.fallback.key = v; })} /></td>
                <td><TextCell label="Label of the fallback" value={d.fallback.label} onChange={(v) => edit((x) => { x.fallback.label = v; })} /></td>
                <td className="muted">Any other scope</td><td className="tc-flag muted">Always</td><td />
              </tr>
            </tbody>
          </table>
          <div style={{ padding: '10px 16px' }}>
            <Button appearance="subtle" size="sm" iconBefore="plus" onClick={() => edit((x) => { x.groups.push({ key: '', label: '', match: [] }); })}>Add group</Button>
          </div>
        </div>
      )}
    </ConfigCard>
  );
}
