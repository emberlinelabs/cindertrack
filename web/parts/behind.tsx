import './behind.css';

/** The edges of those that wait under the one in front: two at most, however many there are. Lies in a box that is `position`ed and cuts nothing. */
export const Behind = ({ count }: { count: number }) => <>{count > 0 && <i className="behind" aria-hidden="true" />}{count > 1 && <i className="behind" data-second="" aria-hidden="true" />}</>;
