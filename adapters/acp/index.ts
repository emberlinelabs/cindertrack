import type { Adapter, ModelChoice, OutsideChat } from '../contract.ts';
import { withFence } from '../fence.ts';
import { heardOnce } from '../heard-once.ts';
import { commandsOf, findAcp, modelsOf, openOf, outsideOf, pageOf, readAcp } from './find.ts';
import { openAcp, usual, type Times } from './open.ts';
import { aboutOf, type Profile } from './profile.ts';

/** An adapter for one agent that speaks the Agent Client Protocol. What it can do is corrected by the agent's own answer each time it is started. */
export function acpAdapter(profile: Profile, times: Times = usual): Adapter {
  const abilities = { ...profile.abilities, permissions: withFence(profile.abilities.permissions, profile.abilities.fence) };
  const told = heardOnce<ModelChoice[]>();
  return {
    ...aboutOf(profile),
    abilities,
    ...(profile.longestCall !== undefined && { longestCall: profile.longestCall }),
    find: (environment, isBrief) => findAcp(profile, abilities, environment, isBrief, (models) => told.leave(environment, models)),
    models: (environment) => told.take(environment) ?? modelsOf(profile, abilities, environment),
    commands: (environment, folder) => commandsOf(profile, abilities, environment, folder),
    open: (start, tell, beside) => (beside && profile.openShared ? profile.openShared(profile, start, tell, beside) : openAcp(profile, abilities, start, tell, times)),
    ...(profile.files ?? (profile.outside && {
      outsideChats: (since: number, environment: NodeJS.ProcessEnv) => outsideOf(profile, abilities, since, environment),
      openOutside: openOf(profile),
    })),
    ...((profile.files || profile.outside) && { outsidePage: (chat: OutsideChat, before: number | null) => pageOf(profile, abilities, chat, before) }),
    ...(profile.limits && { readLimits: profile.limits.read, ...(profile.limits.at && { limitsAt: profile.limits.at }), ...(profile.limits.credit && { credit: profile.limits.credit }) }),
    ...((profile.files || profile.past) && { readsPastInFiles: true }),
    // Whether it can is known only when it is asked.
    readOutside: (chat, quietly) => readAcp(profile, abilities, chat, quietly),
  };
}
