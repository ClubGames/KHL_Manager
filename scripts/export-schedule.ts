// Writes the league calendar of a mod (mods/<id>/schedule.json) from the built-in generator.
// Run with: npx tsx scripts/export-schedule.ts [modId=KHL_2627]
// The generator is deterministic (seeded by season, club count and games per club), so the exported calendar is
// exactly the one the game built for this roster before calendars became files. Edit the file freely afterwards.
// `events` already in the file are kept, and the games are built around their pauses.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseRosterText } from '../src/game/roster';
import { buildSchedule, eventBreaks, parseCalendarEvents, scheduleFileText, scheduleToFile, seasonEvents } from '../src/game/schedule';

const modId = process.argv[2] || 'KHL_2627';
const dir = `public/mods/${modId}`;
const r = parseRosterText(readFileSync(`${dir}/roster.json`, 'utf8'));
const old = existsSync(`${dir}/schedule.json`) ? JSON.parse(readFileSync(`${dir}/schedule.json`, 'utf8')) : null;
const { events, warnings } = parseCalendarEvents(old, r.season);
for (const w of warnings) console.warn(w);
const breaks = events ? eventBreaks(seasonEvents({ calendarEvents: events, calendarEventsSeason: r.season, league: { season: r.season } as never })) : undefined;
const { days } = buildSchedule(r.teams, r.gamesPerTeam, 1, r.season, breaks);
const file = scheduleToFile(days, r.season);
if (events) file.events = old.events;
writeFileSync(`${dir}/schedule.json`, scheduleFileText(file), 'utf8');
console.log(`${dir}/schedule.json: сезон ${file.season}, ${file.games.length} матчей, ${file.days} дней`);
