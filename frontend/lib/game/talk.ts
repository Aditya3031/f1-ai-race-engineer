/** The messages of the lobby: what a player asks for, and what the server tells. Sent as JSON. */
import type { Help, Options } from "./options";
import type { Season } from "./season";
import type { Note, Setup } from "./session";
import type { Table } from "./table";
import type { Compound } from "./tyres";
import type { Leg, Row } from "./weekend";

/** duo: two people in one team; open: up to twenty, each in any car */
export type Kind = "duo" | "open";
/** count: everybody is ready; load: waiting until all have the circuit on screen */
export type State = "lobby" | "count" | "load" | "race";
/** short words between people; there is no free text, so there is nothing to moderate */
export const PHRASES = ["Box this lap", "I'm faster, let me by", "Go ahead, I'll let you by", "Hold position", "Push now", "Save the tyres", "Rain is coming", "Thank you", "Well done", "Sorry"] as const;

export interface Member {
  id: string;
  name: string;
  driver: number;
  help: Help;
  tyre: Compound | null;
  ready: boolean;
  /** connected; has the circuit on screen */
  here: boolean;
  loaded: boolean;
  /** the model this person drives, when it is not the team's car: see components/game/own/built.ts */
  car?: string;
  host: boolean;
  /** milliseconds there and back */
  ping: number;
}
export interface Room {
  code: string;
  kind: Kind;
  /** listed for everybody */
  open: boolean;
  state: State;
  size: number;
  people: Member[];
  options: Options;
  season: Season | null;
  /** part of the weekend: the one under way or the next one */
  part: number;
  /** seconds until it starts */
  count: number;
}
export interface Listed { code: string; host: string; people: number; size: number; circuit: number; options: Pick<Options, "mode" | "format" | "laps" | "weather" | "hour">; state: State }

export type Ask =
  | { k: "hello"; v: number; secret: string; name: string }
  | { k: "name"; name: string }
  | { k: "list" }
  | { k: "create"; kind: Kind; open: boolean; options: Partial<Options>; season?: { team: string; strength: number; length: Season["length"] }; file?: Signed }
  | { k: "join"; code: string }
  | { k: "leave" }
  | { k: "options"; options: Partial<Options> }
  | { k: "open"; open: boolean }
  | { k: "seat"; driver?: number; help?: Help; tyre?: Compound | null; /** "team" or a car made for the game */ car?: string }
  | { k: "ready"; on: boolean }
  | { k: "kick"; id: string }
  | { k: "loaded" }
  | { k: "pit" } | { k: "tyre"; to?: Compound } | { k: "rescue" }
  /** the player has opened the menu: the computer drives on */
  | { k: "menu"; on: boolean }
  | { k: "say"; n: number }
  | { k: "ping"; t: number };

/** A season with the server's seal: nobody can change a result in it. */
export interface Signed { season: Season; seal: string }

export type Tell =
  | { k: "welcome"; id: string; name: string; v: number }
  | { k: "list"; rooms: Listed[] }
  | { k: "room"; room: Room | null; why?: string }
  | { k: "load"; setup: Setup; me: number; options: Options; leg: Leg | null }
  | { k: "notes"; list: Note[] }
  | { k: "result"; leg: Leg | null; rows: Row[]; season: Signed | null }
  | { k: "said"; from: string; name: string; n: number }
  | { k: "pong"; t: number }
  | { k: "error"; text: string }
  | Table;

/** Letters, digits, spaces and a few signs; at most 16. Empty when nothing is left. */
export const cleanName = (v: unknown) => (typeof v === "string" ? v.normalize("NFC").replace(/[^\p{L}\p{N} ._'-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16) : "");
/** no letters that look alike */
export const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const cleanCode = (v: unknown) => (typeof v === "string" ? v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6) : "");
