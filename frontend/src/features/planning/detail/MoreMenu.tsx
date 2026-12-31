import { Button, Icon, type IconName } from '../../../shared/ds';
import { Menu } from '../../../shared/ui/Menu';

export interface MenuItem { label: string; icon?: IconName; title?: string; disabled?: boolean; onClick: () => void }

/** A button that opens a short list of actions; it closes on a pick, Escape or a click outside. */
export function MoreMenu({ label = 'More', icon, items }: { label?: string; icon?: IconName; items: (MenuItem | 'sep')[] }) {
  const first = items.findIndex((item) => item !== 'sep' && !item.disabled);
  return (
    <Menu label={label} align="start" button={(props) => (
      <Button {...props} appearance="secondary" size="sm" iconBefore={icon} iconAfter="chevron-down">{label}</Button>
    )}>
      {(close) => items.map((item, i) => item === 'sep' ? <hr key={i} /> : (
        <button key={item.label} className="tt-menu-item" type="button" role="menuitem" title={item.title}
          autoFocus={i === first} disabled={item.disabled} onClick={() => { close(); item.onClick(); }}>
          {item.icon && <Icon name={item.icon} size={16} />}{item.label}
        </button>
      ))}
    </Menu>
  );
}
