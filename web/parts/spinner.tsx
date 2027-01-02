import { Mark } from './mark.tsx';
import './thinking-loader.css';

/** Something works right now, and what: our ember in the place where others have a ring that turns. `isTold`: it is said to whoever listens when it comes. */
export const Spinner = ({ label, isTold = false }: { label: string; isTold?: boolean }) => <span className="at-work" role={isTold ? 'status' : undefined}><Mark state="working" />{label}</span>;
