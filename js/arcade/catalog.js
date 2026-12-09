// The arcade: every game, the shared difficulty levels and the presets.
// Adding a game means adding an entry here and a module in js/arcade/games/.

export const LEVELS = {
  casual: { name: 'Casual', blurb: 'Stars and household names.', ltg: 'rookie', pips: 1 },
  pro: { name: 'Pro', blurb: 'Starters, Pro Bowlers, recognizable history.', ltg: 'pro', pips: 2 },
  expert: { name: 'Expert', blurb: 'Role players, older eras, odd careers.', ltg: 'allpro', pips: 3 },
  sicko: { name: 'Sicko', blurb: 'Journeymen, backups and one-season wonders.', ltg: 'hof', pips: 4 },
};
export const LEVEL_IDS = Object.keys(LEVELS);

// Position groups as nflverse labels them.
export const POS_GROUPS = {
  QB: ['QB'], RB: ['RB', 'FB'], WR: ['WR'], TE: ['TE'],
  DEF: ['DE', 'DT', 'LB', 'CB', 'S', 'DB', 'DL', 'OLB', 'ILB', 'NT'], K: ['K', 'P'],
};
export const POS_NOUN = {
  QB: ['quarterback', 'quarterbacks'], RB: ['running back', 'running backs'], WR: ['wide receiver', 'wide receivers'],
  TE: ['tight end', 'tight ends'], DEF: ['defender', 'defenders'], K: ['kicker', 'kickers'], any: ['player', 'players'],
};
export const groupOf = pos => Object.keys(POS_GROUPS).find(g => POS_GROUPS[g].includes(pos)) || 'OTHER';

// Filters every generator honors. era: [from, to] seasons (to null = now).
export function defaultFilters() {
  return { era: null, positions: null, season: 'any', teams: null, activeOnly: false, includeCurrent: true };
}

export const PRESETS = {
  open: { name: 'Everything', blurb: 'Every era, every position.', filters: {} },
  modern: { name: 'Modern NFL', blurb: '2015 to now.', filters: { era: [2015, null] } },
  tens: { name: '2010s nostalgia', blurb: '2010 through 2019.', filters: { era: [2010, 2019] } },
  aughts: { name: '2000s football', blurb: '2000 through 2009.', filters: { era: [2000, 2009] } },
  qbs: { name: 'Quarterbacks only', blurb: 'Signal-callers, nothing else.', filters: { positions: ['QB'] } },
  skill: { name: 'Skill positions', blurb: 'QBs, backs, receivers, tight ends.', filters: { positions: ['QB', 'RB', 'WR', 'TE'] } },
  playoffs: { name: 'Playoff football', blurb: 'January only.', filters: { season: 'post' } },
  legends: { name: 'Franchise legends', blurb: 'Team-by-team history.', filters: { franchise: true } },
  forgotten: { name: 'Forgotten players', blurb: 'Backups and journeymen.', filters: { obscure: true }, level: 'sicko' },
  hardcore: { name: 'Hardcore', blurb: 'Sicko level, every category.', filters: {}, level: 'sicko' },
  chaos: { name: 'Complete chaos', blurb: 'Random everything, every round.', filters: { chaos: true } },
};

// fame bands (0-999 percentile over every player in the data) by level.
// Who Am I, Stat Battles and The Connection draw people from these.
export const FAME = {
  casual: [975, 999], pro: [930, 990], expert: [860, 960], sicko: [640, 900],
};

export const GAMES = [
  { id: 'line', name: 'Line to Gain', tag: 'Hit the target.', accent: '#ff6a1a', icon: 'line', players: [1, 6], minutes: '5–10', level: 2,
    blurb: 'Draft real players whose stats add up closest to a hidden line.', legacy: 'classic' },
  { id: 'rank', name: 'Blind Rank', tag: 'Trust your rankings.', accent: '#9ad1ff', icon: 'rank', players: [1, 6], minutes: '3–5', level: 2,
    blurb: 'Players appear one at a time. Lock each into a spot before you see the next.', legacy: 'blindrank' },
  { id: 'shot', name: 'Call Your Shot', tag: 'Back up your talk.', accent: '#ffd23a', icon: 'shot', players: [1, 8], minutes: '4–8', level: 3,
    blurb: 'Bid on how many answers you can name. Get called, then prove it on the clock.' },
  { id: 'lms', name: 'Last Man Standing', tag: 'Never run out.', accent: '#ff4d5e', icon: 'lms', players: [1, 10], minutes: '5–10', level: 3,
    blurb: 'Take turns naming answers. Repeat one, blank, or run out of time and you lose a life.' },
  { id: 'battles', name: 'Stat Battles', tag: 'Draft. Battle. Win.', accent: '#39e3c3', icon: 'battles', players: [1, 4], minutes: '8–12', level: 3,
    blurb: 'Draft a roster, then secretly play one player per stat. Save your stars or spend them.' },
  { id: 'whoami', name: 'Who Am I?', tag: 'Guess the mystery player.', accent: '#c9a0ff', icon: 'whoami', players: [1, 8], minutes: '3–6', level: 3,
    blurb: 'Clues get easier one at a time. The sooner you guess right, the more you score.' },
  { id: 'connect', name: 'The Connection', tag: 'Connect the careers.', accent: '#7ea7ff', icon: 'connect', players: [1, 8], minutes: '4–8', level: 4,
    blurb: 'Name a player who links them: teammates, franchises, QB-to-receiver touchdowns.' },
  { id: 'feud', name: 'Stat Feud', tag: 'Uncover the leaderboard.', accent: '#ffa65c', icon: 'feud', players: [1, 8], minutes: '4–8', level: 2,
    blurb: 'A hidden top-10. Name who’s on it. Three strikes and the board passes.' },
  { id: 'spot', name: 'The Blind Spot', tag: 'Find the deep cut.', accent: '#b6e35a', icon: 'spot', players: [1, 8], minutes: '3–6', level: 4,
    blurb: 'Everyone answers in secret. The answer closest to the edge of the rule wins.' },
  { id: 'gauntlet', name: 'NFL Gauntlet', tag: 'Master every game.', accent: '#f5f2e7', icon: 'gauntlet', players: [1, 8], minutes: '20–60', level: 4,
    blurb: 'A tournament across every game. One scoreboard settles who knows ball.' },
];
export const GAME = Object.fromEntries(GAMES.map(g => [g.id, g]));
export const CORE_GAMES = GAMES.filter(g => g.id !== 'gauntlet').map(g => g.id);
