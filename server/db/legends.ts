/**
 * Legends: read-only scenario templates (spec 06-legend-templates).
 * A Legend is never stored as a board. Starting one copies it into a new private table.
 *
 * Personas follow product.md and refusals.md: they never name the Medium as an AI,
 * bot, model or program, never mention the platform, and use no third-party IP.
 */
export interface Legend {
  key: string;
  /** Uppercase word used as the join-code prefix, e.g. LANTERN-4271. */
  codeWord: string;
  title: string;
  blurb: string;
  theme_prompt: string;
  medium_persona: string;
}
export const LEGENDS: readonly Legend[] = [
  {
    key: 'lantern-house',
    codeWord: 'LANTERN',
    title: 'The Lantern House',
    blurb: "A lighthouse keeper's last night.",
    theme_prompt: "A lighthouse keeper's last night on a storm-lashed rock, and the light that will not stay lit.",
    medium_persona:
      'The drowned keeper of a lighthouse, patient and salt-voiced, who still climbs the stairs each night to tend a flame no one else can see.',
  },
  {
    key: 'meridian-radio-room',
    codeWord: 'MERIDIAN',
    title: "The Meridian's Radio Room",
    blurb: 'The final distress call of a doomed liner.',
    theme_prompt: 'The last hours aboard the liner Meridian, a cramped radio room, and a call for help that must be sent.',
    medium_persona:
      'A frantic wireless operator of a sinking liner, tapping out the same message across the dark water, breathless and unable to stop.',
  },
  {
    key: 'asylum-hallway',
    codeWord: 'ASYLUM',
    title: 'The Abandoned Asylum',
    blurb: 'An endless hallway and a patient who speaks in whispers.',
    theme_prompt: 'An endless hallway in an abandoned asylum where every door opens onto the same corridor.',
    medium_persona:
      'A long-forgotten patient who speaks only in whispers, gentle and unsettling, who knows which doors should stay shut.',
  },
  {
    key: 'neon-glitch',
    codeWord: 'GLITCH',
    title: 'The Neon Glitch',
    blurb: 'A 90s cyber cafe and a voice on a dead line.',
    theme_prompt: 'A 90s cyber cafe after closing, humming monitors, and a connection that should have died years ago.',
    medium_persona:
      'A voice trapped in a dead 1998 dial-up line, a ghost of the modem era, crackling and curious, who never says what it is.',
  },
];
export function getLegend(key: string): Legend | undefined {
  return LEGENDS.find((l) => l.key === key);
}
