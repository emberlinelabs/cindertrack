import { Bot, ClipboardList, Eye, Fence, FilePen, Hand, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { AgentOptions, Permission } from '../../protocol/commands.ts';
import type { Agent } from '../../protocol/services.ts';
import { keyFact, keyOf } from '../frame/keys.ts';
import { Kbd } from '../parts/kbd.tsx';
import { t } from '../words/words.ts';
import { Pick, type Option } from './pick.tsx';

const icons: Record<Permission, LucideIcon> = { ask: Hand, auto: Bot, edits: FilePen, free: TriangleAlert, plan: ClipboardList, read: Eye, fenced: Fence };
/** What never asks stands apart; the last two are rare, and stand behind "More" as long as neither is chosen. */
const order: Permission[][] = [['ask', 'auto', 'edits'], ['free'], ['plan']];
const rare: Permission[] = ['read', 'fenced'];

export function PermissionMenu({ agent, options: { permission: now }, foot, onChange }: { agent: Agent | undefined; options: AgentOptions; foot?: ReactNode; onChange(part: Partial<AgentOptions>): unknown }): ReactNode {
  const can = (some: Permission[]) => some.filter((one) => agent?.abilities.permissions.includes(one)).map((one): Option<Permission> => ({
    value: one, label: t(`box.permissions.${one}`), hint: t(`box.permissionHints.${one}`), icon: icons[one], isOn: one === now, isDanger: one === 'free',
  }));
  const hotkey = keyOf('keys.does.permission');
  const { fact } = keyFact(hotkey);
  const [first = [], free = [], plan = []] = order.map(can);
  return (
    <Pick
      name={t('box.permissionNow', { permission: t(`box.permissions.${now}`) })} what="permission" hotkey={hotkey} now={t(`box.permissions.${now}`)} icon={icons[now]} isDanger={now === 'free'}
      head={agent && t('box.mayDo', { agent: agent.label })} groups={[first, free, [...plan, ...can(rare).filter(({ isOn }) => isOn)]]} more={can(rare).filter(({ isOn }) => !isOn)}
      foot={<>{foot}{fact && <p className="key">{t('box.opensWith')} <Kbd>{fact}</Kbd></p>}</>} onPick={(permission) => onChange({ permission })}
    />
  );
}
