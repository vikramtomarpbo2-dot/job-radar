import { TZ } from "./format";

/** Greetings, headlines and career motivation that change with the time of day, the day, and each visit. */
const HELLO = {
  night: ["Burning the midnight oil", "Still up", "Late-night hunt"],
  morning: ["Good morning", "Rise and shine", "Morning", "Top of the morning"],
  afternoon: ["Good afternoon", "Hello again", "Hey there"],
  evening: ["Good evening", "Evening", "Welcome back"],
};
const HEADLINES = [
  "Your next opportunity starts here.", "Today could be the day.", "Great things are looking for you too.",
  "One good application beats ten rushed ones.", "Your dream job is out there. Let's go find it.",
  "Small steps, big career moves.", "Fresh roles are waiting for you.",
];
const SUBTITLES = [
  "Let's discover the job that's made for you.", "I've sorted today's openings by how well they fit you.",
  "Pick a match, open the apply kit, and you're halfway there.", "Every scan brings new chances. Let's look together.",
  "Your matches are fresh and ranked. Ready when you are.",
];
export const MOTIVATION = [
  "Rejections are redirections. Each “no” narrows the road to your “yes”.",
  "You don't need to be perfect for the role, just a strong fit and clear about why.",
  "Tailor one great application today instead of sending ten generic ones.",
  "Follow-ups get replies. A polite nudge after a week works more often than you'd think.",
  "Your experience is a story. Lead with the result, then how you got there.",
  "Consistency wins job searches: a little every day beats a lot once a week.",
  "Interviewers remember examples, not adjectives. Bring two good stories.",
  "Learning one in-demand skill can open more doors than ten more applications.",
  "Your network is a job board nobody else can see. Message one person today.",
  "Confidence is preparation you can feel. Practise one answer out loud.",
  "The right company is looking for exactly what you've built so far.",
  "Treat your search like a project: clear goals, steady progress, small wins.",
  "Every application teaches you something. Keep what works, drop what doesn't.",
  "Rest is part of the process. A calm mind writes better cover letters.",
  "You're closer than yesterday. Keep going.",
];

export function partOfDay(d = new Date()): keyof typeof HELLO {
  const h = Number(d.toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: TZ }));
  return h < 5 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

/** A fresh combination per visit (seed) that still follows the time of day. */
export function welcome(seed: number, d = new Date()) {
  const day = Math.floor(d.getTime() / 86400000);
  const pick = <T,>(xs: T[], salt: number) => xs[Math.abs(seed + day * 7 + salt) % xs.length];
  const part = partOfDay(d);
  return {
    part,
    hello: pick(HELLO[part], 1),
    headline: pick(HEADLINES, 3),
    subtitle: pick(SUBTITLES, 5),
    motivation: MOTIVATION[day % MOTIVATION.length],
    extra: pick(MOTIVATION, 11),
  };
}
