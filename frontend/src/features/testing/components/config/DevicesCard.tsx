import { Button, Icon } from '../../../../shared/ds';
import { ConfigCard } from './ConfigCard';
import { moveItem, RowMoves } from '../../../../shared/ui/RowMoves';
import { TextCell, WordsField } from './fields';

interface FamilyJson { key: string; label: string; match?: string[]; [other: string]: unknown }
interface DeviceGroupsJson { families: FamilyJson[]; [other: string]: unknown }

export function DevicesCard({ json, editable }: { json: string; editable: boolean }) {
  return (
    <ConfigCard<DeviceGroupsJson> name="device_groups" title="Device families" json={json} editable={editable}
      sub="Devices whose name contains a word are counted together, the first family first. The words also find the device names above the result columns: a name no word matches is an invalid device name. Every family needs at least one word.">
      {(d, edit) => (
        <div style={{ overflowX: 'auto' }}>
          <table className="tc-table tc-form">
            <thead><tr><th>Key</th><th>Label</th><th>Words in the device name</th><th><span className="sr-only">Order</span></th></tr></thead>
            <tbody>
              {d.families.map((f, i) => (
                <tr key={i}>
                  <td><TextCell label={`Key of ${f.key}`} mono value={f.key} onChange={(v) => edit((x) => { x.families[i].key = v; })} /></td>
                  <td><TextCell label={`Label of ${f.key}`} value={f.label} onChange={(v) => edit((x) => { x.families[i].label = v; })} /></td>
                  <td>
                    <WordsField label={`Words of ${f.key}`} wide placeholder="word, word" words={f.match ?? []} onChange={(w) => edit((x) => { x.families[i].match = w; })} />
                    {!(f.match ?? []).length && (
                      <div className="tc-error" style={{ marginTop: 4 }}>
                        <Icon name="triangle-alert" size={14} />Add at least one word: this family finds no device.
                      </div>
                    )}
                  </td>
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
