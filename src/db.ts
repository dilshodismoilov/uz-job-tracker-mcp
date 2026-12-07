import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { UserError } from "./errors.js";

export const STATUSES = ["saved", "applied", "interview", "offer", "rejected", "archived"] as const;
export type Status = (typeof STATUSES)[number];

export const CURRENCIES = ["UZS", "USD", "EUR", "RUB"] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface NewVacancy {
  title: string;
  company: string;
  description: string;
  url?: string | undefined;
  location?: string | undefined;
  salaryMin?: number | undefined;
  salaryMax?: number | undefined;
  currency?: Currency | undefined;
  source?: string | undefined;
}

export interface Vacancy {
  id: number;
  title: string;
  company: string;
  description: string;
  url: string | null;
  location: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  currency: Currency | null;
  source: string | null;
  status: Status;
  coverLetter: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StatusChange {
  status: Status;
  note: string | null;
  changedAt: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS vacancies (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  company      TEXT NOT NULL,
  description  TEXT NOT NULL,
  url          TEXT UNIQUE,
  location     TEXT,
  salary_min   REAL,
  salary_max   REAL,
  currency     TEXT,
  source       TEXT,
  status       TEXT NOT NULL DEFAULT 'saved',
  cover_letter TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS status_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  vacancy_id  INTEGER NOT NULL REFERENCES vacancies(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,
  note        TEXT,
  changed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_vacancies_status ON vacancies(status);
`;

type Row = Record<string, unknown>;

function toVacancy(row: Row): Vacancy {
  return {
    id: Number(row.id),
    title: String(row.title),
    company: String(row.company),
    description: String(row.description),
    url: (row.url as string | null) ?? null,
    location: (row.location as string | null) ?? null,
    salaryMin: (row.salary_min as number | null) ?? null,
    salaryMax: (row.salary_max as number | null) ?? null,
    currency: (row.currency as Currency | null) ?? null,
    source: (row.source as string | null) ?? null,
    status: row.status as Status,
    coverLetter: (row.cover_letter as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

/** All persistence lives here, so tools never write SQL directly. */
export class VacancyStore {
  private db: DatabaseSync;

  /** @param path a file path, or ":memory:" for tests */
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  save(v: NewVacancy): { vacancy: Vacancy; created: boolean } {
    if (v.url) {
      const existing = this.db.prepare("SELECT * FROM vacancies WHERE url = ?").get(v.url) as Row | undefined;
      if (existing) return { vacancy: toVacancy(existing), created: false };
    }
    if (v.salaryMin != null && v.salaryMax != null && v.salaryMin > v.salaryMax) {
      throw new UserError(`salary_min (${v.salaryMin}) is greater than salary_max (${v.salaryMax}).`);
    }
    const result = this.db
      .prepare(
        `INSERT INTO vacancies (title, company, description, url, location, salary_min, salary_max, currency, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        v.title,
        v.company,
        v.description,
        v.url ?? null,
        v.location ?? null,
        v.salaryMin ?? null,
        v.salaryMax ?? null,
        v.currency ?? null,
        v.source ?? null,
      );
    const id = Number(result.lastInsertRowid);
    this.db.prepare("INSERT INTO status_history (vacancy_id, status, note) VALUES (?, 'saved', NULL)").run(id);
    return { vacancy: this.get(id), created: true };
  }

  get(id: number): Vacancy {
    const row = this.db.prepare("SELECT * FROM vacancies WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new UserError(`No vacancy with id ${id}. Call list_vacancies to see saved ids.`);
    return toVacancy(row);
  }

  list(opts: { status?: Status | undefined; search?: string | undefined; limit?: number | undefined } = {}): Vacancy[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.status) {
      where.push("status = ?");
      params.push(opts.status);
    }
    if (opts.search) {
      where.push("(title LIKE ? OR company LIKE ? OR description LIKE ?)");
      const like = `%${opts.search}%`;
      params.push(like, like, like);
    }
    const sql =
      "SELECT * FROM vacancies" +
      (where.length ? ` WHERE ${where.join(" AND ")}` : "") +
      " ORDER BY updated_at DESC, id DESC LIMIT ?";
    params.push(opts.limit ?? 50);
    return (this.db.prepare(sql).all(...params) as Row[]).map(toVacancy);
  }

  /** How many vacancies sit in each status, e.g. { saved: 4, applied: 2 }. */
  countsByStatus(): Partial<Record<Status, number>> {
    const rows = this.db.prepare("SELECT status, COUNT(*) AS n FROM vacancies GROUP BY status").all() as Row[];
    return Object.fromEntries(rows.map((r) => [r.status as Status, Number(r.n)]));
  }

  updateStatus(id: number, status: Status, note?: string): Vacancy {
    this.get(id); // throws a UserError if missing
    this.db
      .prepare("UPDATE vacancies SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .run(status, id);
    this.db.prepare("INSERT INTO status_history (vacancy_id, status, note) VALUES (?, ?, ?)").run(id, status, note ?? null);
    return this.get(id);
  }

  history(id: number): StatusChange[] {
    const rows = this.db
      .prepare("SELECT status, note, changed_at FROM status_history WHERE vacancy_id = ? ORDER BY id")
      .all(id) as Row[];
    return rows.map((r) => ({
      status: r.status as Status,
      note: (r.note as string | null) ?? null,
      changedAt: String(r.changed_at),
    }));
  }

  saveCoverLetter(id: number, text: string): Vacancy {
    this.get(id);
    this.db
      .prepare("UPDATE vacancies SET cover_letter = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
      .run(text, id);
    return this.get(id);
  }

  delete(id: number): void {
    const { changes } = this.db.prepare("DELETE FROM vacancies WHERE id = ?").run(id);
    if (Number(changes) === 0) throw new UserError(`No vacancy with id ${id}.`);
  }

  close(): void {
    this.db.close();
  }
}
