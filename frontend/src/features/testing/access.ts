import { can } from '../../shared/api/queries';
import type { Me } from '../../shared/api/types';

export function testingAccess(me: Me | undefined) {
  return { tool: can(me, 'testing', 'write'), config: !!me?.admin };
}
