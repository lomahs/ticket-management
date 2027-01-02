import { createContext } from 'react';

export const ConfigContext = createContext<{
  anken: string | null;
  affected: string;
  own: string[];
  conflict: boolean;
}>({ anken: null, affected: '', own: [], conflict: false });
