import type { FakeWorkspace } from "./fake-tools.ts"

/** The fixed clock every recorded answer uses: noon UTC, after every listed edit has settled. */
export const NOW = Date.parse("2026-11-20T12:00:00.000Z")

/** Two invented workspaces: one person, a few pages, no real account, no secret. */
export const WORKSPACES: Readonly<Record<"work" | "personal", FakeWorkspace>> = {
  work: {
    id: "ws-work",
    name: "Northwind Studio",
    user: { id: "u-ana", name: "Ana Silva", type: "person" },
    plan: "business",
    calendars: [
      { accountId: "cal-ana", calendarId: "cal-work", summary: "Work calendar", primary: true },
      { accountId: "cal-ana", calendarId: "cal-personal", summary: "Personal calendar" },
    ],
    pages: [
      {
        id: "p-work-1",
        type: "page",
        title: "Queue migration notes",
        edited_at: "2026-11-18T10:15:00.000Z",
        edited_by: "u-ana",
        created_by: "u-ana",
        url: "https://app.notion.com/p/p-work-1?pvs=4",
      },
      {
        id: "p-work-2",
        type: "page",
        title: "Launch checklist",
        edited_at: "2026-11-19T08:40:00.000Z",
        edited_by: "u-ana",
        created_by: "u-ana",
        url: "https://www.notion.so/p-work-2",
      },
      {
        id: "p-work-3",
        type: "database",
        title: "Someone else's tracker",
        edited_at: "2026-11-17T16:00:00.000Z",
        edited_by: "u-other",
        created_by: "u-other",
        url: "https://app.notion.com/p/p-work-3",
      },
      {
        id: "p-work-4",
        type: "page",
        title: "External link",
        edited_at: "2026-11-18T11:00:00.000Z",
        edited_by: "u-ana",
        created_by: "u-ana",
        url: "https://example.com/p/p-work-4",
      },
    ],
    events: [
      {
        accountId: "cal-ana",
        calendarId: "cal-work",
        eventId: "event-standup",
        summary: "Queue migration standup",
        start: "2026-11-21T09:00:00.000Z",
        end: "2026-11-21T09:30:00.000Z",
        location: "Room 2",
        joinUrl: "https://meet.example.com/standup",
        url: "https://app.notion.com/p/event-standup",
        attendees: [{ email: "ana@example.com", displayName: "Ana Silva" }],
      },
      {
        accountId: "cal-ana",
        calendarId: "cal-work",
        eventId: "event-review",
        summary: "Launch review",
        start: "2026-11-23T14:00:00.000Z",
        end: "2026-11-23T15:00:00.000Z",
        attendees: [
          { email: "ana@example.com", displayName: "Ana Silva" },
          { email: "ben@example.com", displayName: "Ben Okafor" },
        ],
      },
      {
        accountId: "cal-ana",
        calendarId: "cal-personal",
        eventId: "event-outside",
        summary: "Out of the window",
        start: "2026-12-04T10:00:00.000Z",
      },
      {
        accountId: "cal-ana",
        calendarId: "cal-work",
        eventId: "event-malformed",
        summary: "No start",
        start: "not-a-time",
      },
    ],
    comments: {
      "p-work-1": [
        {
          id: "comment-1",
          discussionId: "discussion-1",
          author: "Ana Silva",
          text: "The migration notes read well.",
          created: "2026-11-18T10:30:00.000Z",
          resolved: false,
          url: "https://app.notion.com/p/p-work-1#comment-1",
        },
        {
          id: "comment-2",
          discussionId: "discussion-1",
          author: "Ben Okafor",
          text: "Resolved note.",
          created: "2026-11-18T11:00:00.000Z",
          resolved: true,
        },
      ],
    },
    users: [
      { id: "u-ana", name: "Ana Silva", email: "ana@example.com", type: "person" },
      { id: "u-ben", name: "Ben Okafor", email: "ben@example.com", type: "person" },
    ],
    rows: {
      "collection://tracker": [
        {
          id: "row-1",
          url: "https://app.notion.com/p/row-1",
          properties: {
            Name: { title: [{ plain_text: "Queue migration notes" }] },
            Status: { select: { name: "In progress" } },
            Due: { date: { start: "2026-11-30" } },
            Points: 3,
            Done: false,
            Owner: { people: [{ name: "Ana Silva" }] },
          },
        },
        {
          id: "row-2",
          url: "https://app.notion.com/p/row-2",
          properties: {
            Name: { title: [{ plain_text: "Launch checklist" }] },
            Status: { select: { name: "Done" } },
            Due: { date: { start: "2026-11-19", end: "2026-11-20" } },
            Points: 1,
            Done: true,
          },
        },
      ],
    },
  },
  personal: {
    id: "ws-personal",
    name: "Personal",
    user: { id: "u-ana-home", name: "Ana Silva", type: "person" },
    plan: "business",
    calendars: [{ accountId: "cal-ana-home", calendarId: "cal-home", summary: "Home calendar", primary: true }],
    comments: {},
    users: [{ id: "u-ana-home", name: "Ana Silva", email: "ana@example.com", type: "person" }],
    pages: [
      {
        id: "p-personal-1",
        type: "page",
        title: "Weekend plan",
        edited_at: "2026-11-17T19:05:00.000Z",
        edited_by: "u-ana-home",
        created_by: "u-ana-home",
        url: "https://app.notion.com/p/p-personal-1",
      },
      {
        id: "p-personal-2",
        type: "page",
        title: "Reading list",
        edited_at: "2026-11-16T20:00:00.000Z",
        edited_by: "u-ana-home",
        created_by: "u-other",
        url: "https://www.notion.so/p-personal-2",
      },
    ],
    events: [
      {
        accountId: "cal-ana-home",
        calendarId: "cal-home",
        eventId: "event-weekend",
        summary: "Weekend plan",
        start: "2026-11-22",
        end: "2026-11-23",
      },
    ],
  },
}
