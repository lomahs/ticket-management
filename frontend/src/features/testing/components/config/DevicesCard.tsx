import { Button } from '../../../../shared/ds';
import { ConfigCard } from './ConfigCard';
import { moveItem, RowMoves, TextCell, WordsField } from './fields';

interface FamilyJson { key: string; label: string; match?: string[]; [other: string]: unknown }
interface DeviceGroupsJson { families: FamilyJson[]; [other: string]: unknown }

export function DevicesCard({ json, editable }: { json: string; editable: boolean }) {
  return (
    <ConfigCard<DeviceGroupsJson> name="device_groups" title="Device families" json={json} editable={editable}
      sub="Devices whose name contains a word are counted together, the first family first. A device no word matches is a family of its own.">
      {(d, edit) => (
        <div style={{ overflowX: 'auto' }}>
          <table className="tc-table tc-form">
            <thead><tr><th>Key</th><th>Label</th><th>Words in the device name</th><th><span className="sr-only">Order</span></th></tr></thead>
            <tbody>
              {d.families.map((f, i) => (
                <tr key={i}>
                  <td><TextCell label={`Key of ${f.key}`} mono value={f.key} onChange={(v) => edit((x) => { x.families[i].key = v; })} /></td>
                  <td><TextCell label={`Label of ${f.key}`} value={f.label} onChange={(v) => edit((x) => { x.families[i].label = v; })} /></td>
                  <td><WordsField label={`Words of ${f.key}`} wide words={f.match ?? []} onChange={(w) => edit((x) => { x.families[i].match = w; })} /></td>
                  <td><RowMoves name={f.key || 'family'} i={i} count={d.families.length} move={(a, b) => edit((x) => moveItem(x.families, a, b))} remove={() => edit((x) => { x.families.splice(i, 1); })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ padding: '10px 16px' }}>
            <Button appearance="subtle" size="sm" iconBefore="plus" onClick={() => edit((x) => { x.families.push({ key: '', label: '', match: [] }); })}>Add family</Button>
          </div>
        </div>
      )}
    </ConfigCard>
  );
}
