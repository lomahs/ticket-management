import { Link } from '@tanstack/react-router';
import { Icon } from '../../../shared/ds';

/**
 * The Function Matrix has no tabs of its own: the Matrix is the screen (its tab names it), and Setting phase is a page of its
 * settings, opened from the Matrix's Phase settings button and left by the back link.
 */
export function MatrixHeader({ epic, tab }: { epic: string; tab: 'matrix' | 'phases' }) {
  if (tab === 'matrix') return <h1 className="sr-only">Function Matrix</h1>;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Link to="/anken/$epic/matrix" params={{ epic }} className="back-link hv-bg" aria-label="Back to Function matrix" title="Back to Function matrix">
        <Icon name="arrow-left" size={16} />
      </Link>
      <h1 className="h1" style={{ fontSize: 18 }}>Setting phase</h1>
    </div>
  );
}
