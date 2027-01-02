import { Button, type ButtonProps } from './Button';

/** An on/off setting that takes effect at once: its name (children, or `aria-label`) and the switch. Styles: `.switch-track`. */
export function Switch({ checked, children, ...rest }: Omit<ButtonProps, 'role' | 'appearance' | 'size'> & { checked: boolean }) {
  return (
    <Button size="sm" appearance="subtle" role="switch" aria-checked={checked} {...rest}>
      {children}
      <span className="switch-track" aria-hidden="true" />
    </Button>
  );
}
