import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SiteHeader } from '../components/SiteHeader';
import { DmFooter } from '../components/DmFooter';
import { imgSrc } from '../lib/api';
import { StatImg } from '../components/game/StatIcon';
import { resetTutorial } from '../hooks/useOnboardingTutorial';

const Section = ({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) => (
  <div id={id} className={`space-y-3${id ? ' scroll-mt-4' : ''}`}>
    <h3 className="text-amber-400 font-black uppercase tracking-tighter text-xl">{title}</h3>
    {children}
  </div>
);

// The "More to know" groups, in page order.
const GROUPS = {
  dice: 'Dice and difficulty',
  damage: 'Damage, downed, healing and party wipes',
  helping: 'Helping the party',
  items: 'Items, enchanting and trading',
  aiHeroes: 'AI heroes',
  saga: 'One evening or a long saga',
  planning: 'Planning and templates',
  settings: 'Settings that change play',
  sharing: 'Sharing, realms and TVs',
  privacy: 'Privacy and source',
};

const Group = ({ id, children }: { id: keyof typeof GROUPS; children: React.ReactNode }) => (
  <details id={id} className="scroll-mt-4">
    <summary className="cursor-pointer text-amber-400 hover:text-amber-300">
      <h3 className="inline font-black uppercase tracking-tighter text-xl">{GROUPS[id]}</h3>
    </summary>
    <div className="pt-4 pb-6 space-y-5">{children}</div>
  </details>
);

const SubSection = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="space-y-3">
    <h4 className="text-amber-200 font-black text-lg">{title}</h4>
    {children}
  </div>
);

const openGroup = (id: string) => {
  const group = document.getElementById(id) as HTMLDetailsElement;
  group.open = true;
  group.scrollIntoView?.({ block: 'start' });
  group.querySelector('summary')?.focus({ preventScroll: true });
};

const scrollToSection = (id: string) => {
  document.getElementById(id)?.scrollIntoView?.({ block: 'start' });
};

const Row =({ label, value, color = 'text-white' }: { label: React.ReactNode; value: string; color?: string }) => (
  <div className="flex justify-between items-center gap-6 py-2 border-b border-slate-800">
    <span className="text-slate-300 text-base">{label}</span>
    <span className={`text-base font-black ${color}`}>{value}</span>
  </div>
);

export const HowToPlay = () => {
  const navigate = useNavigate();
  const [tutorialQueued, setTutorialQueued] = useState(false);

  return (
    <div className="h-screen bg-slate-950 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-slate-900 via-slate-950 to-slate-950 text-white flex flex-col overflow-hidden">
      <SiteHeader />

      {/* Scrollable content */}
      <div className="flex-1 overflow-y-auto px-4 md:px-8 pt-6 min-h-0 relative z-[10]">
        <div className="max-w-5xl mx-auto space-y-8 animate-in fade-in zoom-in duration-500 pb-6">
          <div>
            <h1 className="text-5xl md:text-6xl font-display font-black text-amber-500 italic tracking-tighter">How to Play</h1>
            <p className="text-slate-400 text-lg mt-2">No DM experience required. Just vibes and a d20.</p>
          </div>

          <h2 className="text-3xl md:text-4xl font-display font-black text-amber-500 italic tracking-tighter">Start here</h2>
          <div className="bg-slate-900/80 border-2 border-slate-800 rounded-[32px] p-6 md:p-10 space-y-10">
            <Section title="What this is">
              <p className="text-slate-300 text-lg leading-relaxed">
                You and your family play heroes in a story the AI Dungeon Master makes up as you go. Each turn, one hero says what they try, the dice decide how well it goes, and the DM tells you what happens. Your goal is the quest the DM gives you at the start: work together and reach the finale. Most adventures fit one evening.
              </p>
            </Section>

            <Section title="Start your first adventure">
              <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                <li><strong>Get Me Rollin'</strong>: a short guided adventure with heroes ready to go. Best for a first game. Home shows it until your realm has an adventure, and First Setup offers it as <strong>Start the guided adventure</strong>.</li>
                <li><strong>Roll the Bones</strong>: a fresh adventure with a ready-made party, straight away.</li>
                <li><strong>Plan your own</strong>: press <strong>New adventure</strong> (<strong>or start your own</strong> while your realm is empty), then <strong>Apprentice</strong> for a few easy questions or <strong>Grognard</strong> to plan every detail.</li>
                <li>Coming back? Press <strong>Play</strong> on the Continue card on Home.</li>
              </ul>
            </Section>

            <Section title="How a turn works">
              <ol className="list-decimal space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                <li>The DM describes the scene. The hero who is up is shown above the action box.</li>
                <li>Say what your hero tries, in your own words: type it or use the mic. Anything goes: swing from the chandelier, offer the guard a sandwich.</li>
                <li>The game rolls a d20 for you and adds <button type="button" onClick={() => scrollToSection('stats')} className="text-amber-400 hover:text-amber-300 underline text-left">the stat that fits</button>. Reach the number shown on the die and it works; miss, and something goes wrong.</li>
                <li>The DM tells you what happens, and the next hero is up.</li>
              </ol>
            </Section>

            <Section title="If you get stuck">
              <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                <li><strong className="text-sky-300">Give me ideas</strong>: a few things your hero could try.</li>
                <li><strong className="text-sky-300">Ask the DM</strong>: ask about the scene. It doesn't use up your turn.</li>
                <li><strong className="text-amber-300">Undo</strong>: a typed action waits a moment before it goes, so you can take it back.</li>
              </ul>
            </Section>

            <Section title="Staying alive">
              <p className="text-slate-300 text-lg leading-relaxed">
                Every hero has HP (hit points). Failing in a fight costs a little HP; outside a fight it rarely does. A hero at 0 HP is downed and skips turns until a teammate heals or wakes them. If the whole party goes down, a rescue may save you, depending on the adventure's difficulty.
              </p>
            </Section>

            <Section id="stats" title="The three stats">
              <Row label={<span className="flex items-center gap-2"><StatImg stat="might" size="10" rounded /> Might</span>} value="Hit things, break things, be a wrecking ball" />
              <Row label={<span className="flex items-center gap-2"><StatImg stat="magic" size="10" rounded /> Magic</span>} value="Spells, arcane effects, summoning problems" />
              <Row label={<span className="flex items-center gap-2"><StatImg stat="mischief" size="10" rounded /> Mischief</span>} value="Sneak, lie, steal, convince the dragon you're the tax collector" />
              <p className="text-slate-500 text-base mt-3">Items in your inventory can grant passive bonuses to any stat. No equipping needed. Short-lived hero effects can briefly boost or penalize a stat.</p>
            </Section>
          </div>

          <h2 className="text-3xl md:text-4xl font-display font-black text-amber-500 italic tracking-tighter">More to know</h2>
          <nav aria-label="More to know" className="text-base leading-relaxed">
            {Object.entries(GROUPS).map(([id, title], index) => (
              <span key={id}>
                {index > 0 && <span className="text-slate-500"> · </span>}
                <button type="button" onClick={() => openGroup(id)} className="text-amber-400 hover:text-amber-300 underline text-left">{title}</button>
              </span>
            ))}
          </nav>

          <div className="bg-slate-900/80 border-2 border-slate-800 rounded-[32px] p-6 md:p-10 space-y-6">
            <Group id="dice">
              <SubSection title="🎲 Die Hard: Rolling the Dice">
                <p className="text-slate-300 text-lg leading-relaxed mb-3">
                  The game rolls for you, so no physical dice needed. Meet or beat the target to succeed. Using or giving an item and answering a riddle never roll.
                </p>
                <Row label="Easy" value="Around 8" color="text-emerald-400" />
                <Row label="Normal" value="Around 12" color="text-amber-400" />
                <Row label="Hard" value="Around 16" color="text-rose-400" />
                <p className="text-slate-400 text-base mt-4 leading-relaxed">
                  These are baselines, not rules. The AI adjusts the exact target per action based on context - picking a lock in complete darkness is harder than in daylight, even if both are labeled <em>normal</em>. An action you type starts from your adventure's difficulty and moves up to 4 either way. The precise number is shown on the die before you roll.
                </p>
                <p className="text-slate-500 text-base mt-3 italic">
                  Big wins and big misses have impact. Strong results add extra story weight; extreme results are legendary or catastrophic.
                </p>
                <p className="text-slate-500 text-base mt-3 italic">
                  Natural 1 always fails with extreme impact. Natural 20 always succeeds with extreme impact.
                </p>
                <p className="text-slate-400 text-base mt-3 leading-relaxed">
                  Victories should move the adventure forward. When a fight or hard challenge is resolved, the story should carry you into the next clue, route, reward, threat, or decision instead of lingering on the finished scene.
                </p>
                <p className="text-slate-400 text-base mt-3 leading-relaxed">
                  Riddles are answered in your own words, with no dice roll: the riddle decides. If the DM cannot tell what you mean, it asks you a short question first. Just answer it ("yes", "the goblin") and your action carries on. Nothing happens and no turn is spent until your action is sent.
                </p>
              </SubSection>
            </Group>
            <Group id="damage">
              <SubSection title="Damage & HP">
                <Row label="Fail an easy action in a fight" value="-1 HP" color="text-amber-400" />
                <Row label="Fail a normal action in a fight" value="-2 HP" color="text-amber-500" />
                <Row label="Fail a hard action in a fight" value="-3 HP" color="text-rose-400" />
                <Row label="Strong failure impact in a fight" value="+1 HP damage" color="text-orange-400" />
                <Row label="Extreme failure impact in a fight" value="+2 HP damage" color="text-rose-400" />
                <Row label="Fail outside a fight" value="No HP lost" color="text-emerald-400" />
                <p className="text-slate-500 text-base mt-3">Outside a fight, only a real hazard like a trap, or a hard action that goes badly wrong, costs HP, and never more than 1. Only the acting character takes damage. HP can't go below 0.</p>
              </SubSection>
              <SubSection title="💀 Downed State">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Reach 0 HP and your hero is <strong className="text-white">downed</strong>. They collapse and their turns are skipped. A teammate can bring them back with a healing item or by trying to heal or wake them ("I pour my healing magic into Zara"). A rest or a party rescue can revive them too.
                </p>
              </SubSection>
              <SubSection title="Healing Allies">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Healing is party-friendly. A hero can use a healing item on themselves, another injured hero, or a downed teammate. Typed healing actions can also target another party member - name who receives the healing so the DM applies HP to the right hero.
                </p>
                <p className="text-slate-500 text-base mt-3">
                  A failed healing or support attempt does not hurt the healer, and a successful one always restores HP.
                </p>
              </SubSection>
              <SubSection title="🐉 Party Wipes">
                <p className="text-slate-300 text-lg leading-relaxed">
                  If <em>everyone</em> goes down at once, the backend checks how many rescues your difficulty allows:
                </p>
                <div className="space-y-2 mt-3">
                  <div className="text-base text-slate-300 p-4 bg-amber-900/20 border border-amber-800/40 rounded-2xl">
                    <strong className="text-amber-400">First wipe 🐉</strong> - A magical intervention (dragon, time rewind, divine coincidence) saves the party at 1 HP each and pulls them a step back. A fight pauses: the foes wait, and your next action is a safe breather (attack and the fight is back on).
                  </div>
                  <div className="text-base text-slate-300 p-4 bg-slate-800/60 border border-slate-700 rounded-2xl">
                    <strong className="text-slate-300">Further wipes 🏕️</strong> - The party wakes up somewhere safe and quiet, and the fight is over. Battered, humbled, alive.
                  </div>
                  <div className="text-base text-slate-300 p-4 bg-rose-900/20 border border-rose-800/40 rounded-2xl">
                    <strong className="text-rose-400">No rescues left 💀</strong> - The campaign is over. How many chances you get depends on difficulty: easy is unlimited, normal gets 2, hard gets 1, and zug-ma-geddon gives you none.
                  </div>
                </div>
              </SubSection>
            </Group>
            <Group id="helping">
              <SubSection title="Support Actions">
                <p className="text-slate-300 text-lg leading-relaxed">
                  The active hero can spend their turn supporting the party instead of fighting or exploring. Two quick support actions are available without typing:
                </p>
                <div className="space-y-2 mt-3">
                  <div className="text-base text-slate-300 p-4 bg-slate-800/60 border border-slate-700 rounded-2xl">
                    <strong className="text-emerald-400">Rally everyone ✦</strong> - Under <strong className="text-emerald-400">Help someone</strong> (below the action box), or press [R], to rally the whole group. The active hero uses their strongest stat to inspire an advantage for everyone. A rally inspires the party once per scene, or once per fight: rallying again there still rolls but gives nothing new. A confirmation popup previews the roll first.
                  </div>
                  <div className="text-base text-slate-300 p-4 bg-slate-800/60 border border-slate-700 rounded-2xl">
                    <strong className="text-blue-400">Bless</strong> - Tap any party member's portrait, then tap <strong className="text-blue-300">Bless</strong>. The active hero grants that teammate a short-lived magical protection or lucky edge.
                  </div>
                  <div className="text-base text-slate-300 p-4 bg-slate-800/60 border border-slate-700 rounded-2xl">
                    <strong className="text-emerald-400">Aid</strong> - Tap any party member's portrait, then tap <strong className="text-emerald-300">Aid</strong>. The active hero sets up a clever assist so the target gets a small bonus on their next action.
                  </div>
                </div>
                <p className="text-slate-500 text-base mt-3">All three live under <strong className="text-emerald-400">Help someone</strong> below the action box, which [O] opens (the [E], [A] and [R] shortcuts and the hero cards still work too). Bless and Aid can only target active (non-downed) party members, and the acting hero cannot target themselves. All three support actions use a confirmation popup so you see the roll preview before committing.</p>
              </SubSection>
              <SubSection title="Temporary Effects">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Support actions can briefly empower a teammate with courage, haste, shield magic, luck, or a blessing. NPCs and enemies can also curse, rattle, slow, or jinx a hero with small temporary penalties.
                </p>
                <p className="text-slate-500 text-base mt-3">
                  Effects belong to the hero, fade after a few turns or uses, and clear when that hero is downed. Bless Finn directly for a temporary effect; bless Finn's dagger to change the item.
                </p>
              </SubSection>
            </Group>
            <Group id="items">
              <SubSection title="Items">
                <p className="text-slate-300 text-lg leading-relaxed mb-3">
                  Defeating enemies can drop loot - easy adventures are generous, normal ones usually reward real fights, hard ones save loot for notable threats, and zug-ma-geddon is stingy unless something big falls. Loot goes to the hero who struck the finishing blow. The AI may also reward items through exploration and story moments. From the inventory panel you can:
                </p>
                <Row
                  label={
                    <span className="flex items-center gap-2">
                      <img loading="lazy" decoding="async" src={imgSrc('/images/icon_potion.webp')} alt="" className="w-8 h-8 object-contain mix-blend-screen flex-shrink-0" />
                      Use
                    </span>
                  }
                  value="Apply a healing item to yourself or a teammate (even a downed one)"
                />
                <Row
                  label={
                    <span className="flex items-center gap-2">
                      <img loading="lazy" decoding="async" src={imgSrc('/images/icon_scroll.webp')} alt="" className="w-8 h-8 object-contain mix-blend-screen flex-shrink-0" />
                      Give
                    </span>
                  }
                  value="Hand a transferable item to another party member"
                />
                <p className="text-slate-500 text-base mt-3">Using and giving items doesn't cost a roll. They always succeed. Tapping Use or Give adds the item to your action as a little tag: you can still change the words, then confirm it like any other action. Story moments can also bless, reveal, charge, damage, or bond items so old gear may gain new properties.</p>
              </SubSection>
              <SubSection title="Enchanting Gear">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Magic, blessings, repairs, discoveries, and clever upgrades can change existing items instead of adding new loot. You can enchant your own item or another party member's item by naming both the hero and the item in your action.
                </p>
                <div className="space-y-2 mt-3">
                  <div className="text-base text-slate-300 p-4 bg-slate-800/60 border border-slate-700 rounded-2xl">
                    <strong className="text-amber-400">Example:</strong> Zara enchants Brom's shield so it glows when danger is near.
                  </div>
                  <div className="text-base text-slate-300 p-4 bg-slate-800/60 border border-slate-700 rounded-2xl">
                    <strong className="text-amber-400">Example:</strong> Mira blesses Finn's dagger with a tiny spark of healing magic.
                  </div>
                </div>
                <p className="text-slate-500 text-base mt-3">Shortcut: open the inventory panel and tap the <strong className="text-indigo-300">Enchant</strong> button next to any item. The active hero will attempt the enchant and a confirmation popup previews the roll before you commit.</p>
                <p className="text-slate-500 text-base mt-2">Item changes can add or adjust bonuses, charges, tags, effects, conditions, healing value, or who an item is bound to.</p>
              </SubSection>
              <SubSection title="🪙 Trading">
                <p className="text-slate-300 text-lg leading-relaxed">
                  When a merchant, vendor, or trader appears in the story, the AI may offer a trade action. Accepting a trade can swap one of your items for something new - choose wisely, trades are final.
                </p>
              </SubSection>
            </Group>
            <Group id="aiHeroes">
              <SubSection title="Setting One Up">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Short a hero? When you create or edit a hero, pick <strong>The AI</strong> under <strong>Who plays this hero?</strong> and give it a role:
                </p>
                <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                  <li><strong className="text-sky-300">Healer</strong>: keeps the family on their feet.</li>
                  <li><strong className="text-sky-300">Tank</strong>: steps in front of danger.</li>
                  <li><strong className="text-sky-300">Helper</strong>: sets up the family heroes.</li>
                </ul>
                <p className="text-slate-300 text-lg leading-relaxed">
                  The role starts out to fit the preset you picked. With only one family hero in the party, <strong>Add an AI healer</strong> sets one up for you. The campaign wizard can add an AI hero beside the heroes it rolls, and a template keeps who plays each of its heroes.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  An AI hero wears a small <strong className="text-sky-300">AI</strong> badge on its portrait, on phones, computers and the TV. Its turns use the same daily adventure energy as yours.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  You can switch a hero between your family and the AI on the party screen, or by tapping the hero between turns. A party always keeps at least one hero your family plays.
                </p>
              </SubSection>
              <SubSection title="When an AI Hero Is Up">
                <p className="text-slate-300 text-lg leading-relaxed">
                  The AI hero waits until the scene has finished appearing and being read aloud, then counts down from 10 and acts by itself. While it counts, you can:
                </p>
                <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                  <li>Tap <strong>Act now</strong> to skip the wait.</li>
                  <li>Tap <strong>Give a hint</strong> to suggest something ("Maybe keep the goblin busy"). The hero still decides.</li>
                  <li>Play that one turn yourselves. Afterwards, the <strong>Play … from now on</strong> button above the action box keeps that hero with you from then on.</li>
                </ul>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Nothing happens while the tab is hidden. When every family hero is down, the AI hero waits until you let it act.
                </p>
              </SubSection>
              <SubSection title="Car Mode and Terminal Mode">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Say or type <strong>go</strong> to let the AI hero act now, or say what it tries to play the turn yourselves.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  If car mode or a voice assistant says a hero's name wrong, edit the hero and write how to say it ("THRUM-bo").
                </p>
              </SubSection>
            </Group>
            <Group id="saga">
              <SubSection title="One Evening">
                <p className="text-slate-300 text-lg leading-relaxed">
                  By default an adventure fits one evening: it opens with a clear goal, builds toward a finale, and ends with an epilogue about what every hero did.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  After everyone has had a few turns the story heads for its finale. A hero's successful move at the decisive moment wins it, and a failed one has consequences (the story can still end with a hard-won lesson). If the finale runs long, you choose: keep playing, or end with an epilogue.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Sometimes trouble is building in a scene, shown as four dots under tonight's quest. Every failed roll fills a dot, and a bad failure fills two. When all four are full, the trouble really happens: things get harder, but the story goes on.
                </p>
              </SubSection>
              <SubSection title="Ending and Continuing">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Open <strong>Story</strong> during play to end when you want:
                </p>
                <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                  <li><strong>Wrap up our adventure</strong>: the DM steers to a finale soon.</li>
                  <li><strong>End here with an epilogue</strong>: stop now, no extra roll.</li>
                </ul>
                <p className="text-slate-300 text-lg leading-relaxed">
                  In car mode say "wrap up" or "end here". A finished adventure can <strong>Continue this world</strong> as a new chapter with the same heroes.
                </p>
              </SubSection>
              <SubSection title="Long-Lived Worlds">
                <p className="text-slate-300 text-lg leading-relaxed">
                  To keep a world going across game nights with no automatic ending, pick <strong>Long-lived world</strong> as the length in the Apprentice flow, or plan it yourself in the <strong>Grognard</strong> flow. Grognard adventures are always long-lived.
                </p>
              </SubSection>
              <SubSection title="XP and Levels">
                <p className="text-slate-300 text-lg leading-relaxed">
                  In a long-lived adventure heroes grow from level 1 to level 10. The whole party earns <strong>XP</strong> for:
                </p>
                <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                  <li>winning a fight</li>
                  <li>solving a riddle</li>
                  <li>striking a deal with a named character in the story (trading an item for one of theirs)</li>
                  <li>finishing a finale</li>
                  <li>starting a new chapter</li>
                </ul>
                <p className="text-slate-300 text-lg leading-relaxed">
                  The first level comes quickly: two won fights, a finale, or one fight plus a riddle and a deal are enough.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Helping earns a hero a little XP of their own, once per fight:
                </p>
                <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                  <li>healing a teammate during a fight (healing yourself, or someone already at full health, doesn't count)</li>
                  <li>helping with a combo that succeeds</li>
                  <li>giving a teammate a boost they then use on a roll in that fight</li>
                  <li>improving a teammate's gear, or crafting an item for them, once they use it in a fight</li>
                </ul>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Switch an adventure to long-lived partway through and the heroes still get the XP for fights already won, riddles already solved and deals already struck in this chapter, once.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Each new level gives the hero 2 more max HP, and everyone at the table sees a quick celebration. Tap a hero to see their level and how close the next one is. A hero brought into a new adventure keeps their level, and one who reaches level 10 earns the title <strong>Ten-acious</strong>.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  As the party levels up, rolls get a little harder and new enemies get a little tougher, so a strong party still has a real fight. The number you need is always shown before you roll.
                </p>
              </SubSection>
              <SubSection title="Traits">
                <p className="text-slate-300 text-lg leading-relaxed">
                  At levels 3, 6 and 9 a hero is offered three <strong>traits</strong>, special talents that fit them, and at least one always helps the party. Level 10 brings one big signature trait automatically, with nothing to pick.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  A small <strong>+</strong> on a hero's portrait means a trait is ready: tap the hero and pick one. You can also pick it right on the level-up celebration, or leave it for later. Their traits stay with them from then on.
                </p>
                <ul className="list-disc space-y-2 pl-6 text-slate-300 text-lg leading-relaxed">
                  <li>A fire, frost or other school trait adds damage when your typed action uses that school, or softens a hit of that school. It never changes the roll.</li>
                  <li>A support trait makes the hero better at helping: bigger heals, stronger buffs, harder-hitting combos when they help a teammate, or better upgrades to a teammate's gear.</li>
                </ul>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Each trait card says in one line what the trait does and when it works, so you know what you are picking.
                </p>
              </SubSection>
              <SubSection title="Turns">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Heroes take turns in order. The active hero is highlighted in the party bar at the top, and only the active hero can perform actions. Between turns, open <strong>Heroes</strong> in the party bar or gear menu to change the party without leaving the scene.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Ideas may spotlight the active hero's traits, involve another active hero's help, use carried gear, turn an NPC conversation into the challenge, or use a specific terrain hazard. An idea that uses one of the hero's traits shows that trait's name.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Spotlight, social, team-up, and gear ideas can add small bonuses to the roll. Clever typed actions can earn those bonuses too when they clearly name the ally, item, or character trait they use.
                </p>
              </SubSection>
              <SubSection title="Coming Back">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Tap any adventure on Home to play it, or open its ⋯ menu for Heroes, Recap and other options. After more than six hours away, Previously lets you read the recap, watch the movie or play right away. Settings lets you replay First Setup.
                </p>
              </SubSection>
            </Group>
            <Group id="planning">
              <SubSection title="Apprentice or Grognard">
                <p className="text-slate-300 text-lg leading-relaxed">
                  <strong>Apprentice</strong> asks a few quick questions and lets the AI plan the rest. <strong>Grognard</strong> lets you write the secret campaign plan yourself.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  To change the plan privately later, choose Edit on Home, then Edit the plan. Regenerate on Review replaces the saved plan immediately.
                </p>
              </SubSection>
              <SubSection title="Campaign Templates">
                <p className="text-slate-300 text-lg leading-relaxed">
                  To play a campaign again, use <strong>Save as template</strong> on the Grognard review step or in an adventure's dialog on the home screen. Saving from an adventure's dialog can also keep its heroes as a ready party, so adventures made from that template start with them at level 1.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  A realm with templates gets <strong>From a template</strong> on the wizard's first screen. Create an adventure from one as saved, or change it first.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  <strong>Campaign Templates</strong> on the home screen lists your templates to rename, change in the wizard or delete. That never changes adventures already started from them.
                </p>
              </SubSection>
            </Group>
            <Group id="settings">
              <p className="text-slate-300 text-lg leading-relaxed">
                Turn on <strong className="text-sky-300">Ideas every turn</strong> in the ⚙ menu to get suggestions without asking. Not sure what's possible? Type a question and tap <strong className="text-sky-300">Ask the DM</strong> below Unleash (or press [D], or say "ask the DM ...").
              </p>
              <p className="text-slate-300 text-lg leading-relaxed">
                Anything that needs a second look (a warning, gear, or something you said out loud) gets a confirm step before it goes out, and <strong className="text-amber-300">Ask before sending</strong> in the ⚙ menu turns that on for every action. In the same menu, <strong>Show the numbers</strong> controls whether ideas show roll targets and odds.
              </p>
              <p className="text-slate-300 text-lg leading-relaxed">
                Use the gear menu to switch from <strong>Plain narration</strong> to <strong>Grand narration</strong> for a more dramatic story on every screen.
              </p>
              <SubSection title="⌨️ Keyboard Shortcuts">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Playing on a computer? Press <strong>?</strong> on the home screen, during an adventure or on its recap to see every shortcut, or pick <strong>Keyboard shortcuts</strong> in the ⚙ menu. Buttons with a key show it in a small badge or in their tooltip.
                </p>
              </SubSection>
            </Group>
            <Group id="sharing">
              <SubSection title="Sharing a Story">
                <p className="text-slate-300 text-lg leading-relaxed">
                  To share at any stage, even after the party falls, turn on <strong>Share this story</strong> in Recap, the chronicle or the ending screen. The link includes new turns as you play.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Anyone with the link can read the story and see the heroes and scene pictures without signing in. Turning it off stops the link.
                </p>
              </SubSection>
              <SubSection title="Sharing a Hero">
                <p className="text-slate-300 text-lg leading-relaxed">
                  To show off one hero, open the hero's card and turn on <strong>Share this hero</strong>. A hero who reaches level 10 also gets the switch on the celebration.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  The link shows the hero's portrait, name, class, level, quirk and earned traits, and the adventure's title, and nothing else.
                </p>
              </SubSection>
              <SubSection title="✉️ Your Party and Realms">
                <p className="text-slate-300 text-lg leading-relaxed">
                  A <strong>realm</strong> is your group's shared space: its adventures, heroes, and adventure energy. Everyone in a realm shares its energy, so inviting people does not add more.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Use <strong>Invite your party</strong> (in the account menu at the top right, or in Settings) to email family or friends a link. They press <strong>Join realm</strong> and are in, without a password. The link works once, for 7 days, so do not forward it.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  Belong to more than one realm? Open the account menu and pick another realm under <strong>Switch realm</strong>. You stay signed in, and the page reloads in the new realm.
                </p>
              </SubSection>
              <SubSection title="📺 Playing on a TV">
                <p className="text-slate-300 text-lg leading-relaxed">
                  On the TV's browser, press <strong>Playing on a TV?</strong> on the sign-in page. The TV shows a code and a QR code. Scan it with a phone that is signed in (or open <strong>/link</strong> and type the code), check that the codes match, and press <strong>Approve</strong>. No typing on the TV and no email on the TV.
                </p>
                <p className="text-slate-300 text-lg leading-relaxed">
                  A TV plays as the person who approved it, in the realm they picked, and can only play: realm, invitation and account settings stay on phones and computers. It signs out after 30 days unused, or 60 days at most. See and sign out your TVs under <strong>Signed-in TVs</strong> in Settings.
                </p>
              </SubSection>
              <SubSection title="⚡ Adventure Energy">
                <p className="text-slate-300 text-lg leading-relaxed">
                  Some realms have a daily allowance: <strong>adventure energy</strong> for turns, ideas, and questions, and a number of <strong>pictures</strong>. When the pictures run out, the story keeps going without them. When the energy runs out, the adventure pauses until the next day. Check <strong>Your Realm</strong> in Settings to see what is left and when it refills.
                </p>
              </SubSection>
            </Group>
            <Group id="privacy">
              <p className="text-slate-300 text-lg leading-relaxed">
                The story you play (scenes, heroes, your actions and any DM Prep) is sent to an AI service to write the narration and pictures. Pictures are stored at links anyone with the link can open. You can delete an adventure from the home screen at any time. Details: <a href="https://github.com/erikzaadi/dnd-fam-ftw/blob/main/docs/privacy-and-data.md" target="_blank" rel="noopener noreferrer" className="text-amber-400 hover:text-amber-300 underline">privacy and data</a>.
              </p>
              <p className="text-slate-400 text-base mt-3 leading-relaxed">
                This game is free software under the AGPL-3.0-or-later license. <a href="https://github.com/erikzaadi/dnd-fam-ftw" target="_blank" rel="noopener noreferrer" className="text-amber-400 hover:text-amber-300 underline">Source code on GitHub</a>.
              </p>
            </Group>
          </div>
        </div>
      </div>

      {/* Pinned bottom buttons */}
      <div className="px-4 md:px-8 pt-3 pb-6 flex-shrink-0 relative z-[10] max-w-5xl w-full mx-auto flex flex-col gap-3">
        <button
          onClick={() => {
            resetTutorial(); setTutorialQueued(true); 
          }}
          disabled={tutorialQueued}
          className="w-full py-3 bg-slate-800 hover:bg-slate-700 disabled:opacity-60 disabled:cursor-not-allowed border-2 border-slate-700 rounded-[20px] font-black uppercase italic tracking-tighter transition-colors text-slate-300 text-sm"
        >
          {tutorialQueued ? 'Tutorial will restart on your next session ✓' : 'Restart Tutorial'}
        </button>
        <button
          onClick={() => navigate('/')}
          className="w-full py-5 bg-amber-600 hover:bg-amber-500 rounded-[20px] font-black uppercase italic tracking-tighter transition-colors shadow-[0_6px_0_rgb(146,64,14)] text-white text-xl"
        >
          Let's Roll
        </button>
      </div>

      <DmFooter />
    </div>
  );
};
