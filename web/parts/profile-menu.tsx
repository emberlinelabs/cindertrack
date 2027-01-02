import type { ReactNode } from 'react';
import { Avatar } from './avatar.tsx';
import { Items, move, type MenuItem } from './menu.tsx';
import { Over } from './over.tsx';
import './profile-menu.css';

/** Who is signed in, and under that what they can do with their account. */
export function ProfileMenu({ button, name, address, items }: { button: ReactNode; name: string; address: string; items: (MenuItem | 'line')[] }) {
  return (
    <Over button={button} kind="menu" name={name} focus="by-key" onKeyDown={(event) => move(event, false)}>
      {(close) => (
        <>
          <div className="profile-menu" role="presentation"><Avatar name={name} /><b><bdi>{name}</bdi></b><small><bdi>{address}</bdi></small></div>
          <hr aria-hidden="true" />
          <Items items={items} find={false} close={close} />
        </>
      )}
    </Over>
  );
}
