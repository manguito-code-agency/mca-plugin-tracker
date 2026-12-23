const json = (value) => ({ stdout: `${JSON.stringify(value)}\n` });
const out = (text) => ({ stdout: `${text}\n` });

export const ISSUE_URL = "https://github.com/acme/widgets/issues/12";
export const LINEAR_URL = "https://linear.app/acme/issue/ENG-12/fix-the-thing";

export function fakeGithub(issue = {}) {
  const tracker = {
    state: "OPEN",
    title: "Fix the thing",
    body: "Steps",
    comments: [],
    created: [],
    ...issue,
  };
  let next = 100;
  const comment = (body) => {
    next += 1;
    const item = {
      id: `IC_${next}`,
      url: `${ISSUE_URL}#issuecomment-${next}`,
      body,
      author: { login: "me" },
      createdAt: "2026-03-02T10:00:05Z",
      viewerDidAuthor: true,
    };
    tracker.comments.push(item);
    return item;
  };
  const view = () => ({
    number: 12,
    title: tracker.title,
    state: tracker.state,
    url: ISSUE_URL,
    body: tracker.body,
    assignees: [{ login: "me" }],
    comments: tracker.comments,
  });
  const commands = {
    "auth status": () => ({}),
    "issue view": () => json(view()),
    "issue list": () =>
      json([view(), ...tracker.created.map((item) => ({ ...item }))]),
    "issue comment": (call) => out(comment(call.input).url),
    "issue create": (call) => {
      const title = call.args.find((arg) => arg.startsWith("--title="));
      const item = {
        number: 13,
        title: title.slice(8),
        url: ISSUE_URL.replace("12", "13"),
        createdAt: "2026-03-02T10:00:05Z",
      };
      tracker.created.push(item);
      return out(`Creating issue\n${item.url}`);
    },
    "issue close": () => {
      tracker.state = "CLOSED";
      return {};
    },
    "issue edit": () => out(ISSUE_URL),
    "api --hostname": (call) => {
      const id = call.args.at(-3).split("/").at(-1);
      const found = tracker.comments.find((item) =>
        item.url.endsWith(`-${id}`),
      );
      if (!found) return { status: 1, stderr: "gh: Not Found (HTTP 404)" };
      found.body = JSON.parse(call.input).body;
      return json({ html_url: found.url });
    },
  };
  const answer = (call) => commands[call.args.slice(0, 2).join(" ")](call);
  return { tracker, answer };
}

export function fakeLinear(issue = {}) {
  const tracker = {
    state: { name: "Todo", type: "unstarted" },
    title: "Fix the thing",
    comments: [],
    created: [],
    links: [],
    ...issue,
  };
  const view = () => ({
    identifier: "ENG-12",
    title: tracker.title,
    description: "Steps",
    url: LINEAR_URL,
    state: tracker.state,
    assignee: { name: "me", displayName: "me" },
    comments: tracker.comments,
  });
  const option = (call, name) =>
    call.args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);
  const commands = {
    "issue view": () => json(view()),
    "auth whoami": () => out("User: Me Myself\n  Display name: me"),
    "issue mine": () => json([view()]),
    "issue query": () => json([view(), ...tracker.created]),
    "issue comment list": () => json(tracker.comments),
    "issue comment add": (call) => {
      const id = option(call, "--id");
      const url = `${LINEAR_URL}#comment-${id.slice(0, 8)}`;
      tracker.comments.push({
        id,
        url,
        body: call.input,
        user: { displayName: "me" },
        createdAt: "2026-03-02T10:00:05.000Z",
      });
      return out(`✓ Added comment to issue ENG-12\n${url}`);
    },
    "issue comment update": (call) => {
      const found = tracker.comments.find((item) => item.id === call.args[3]);
      if (!found) return { status: 3, stderr: "✗ Comment not found" };
      found.body = call.input;
      return out(`✓ Updated comment\n${found.url}`);
    },
    "issue create": (call) => {
      const item = {
        identifier: "ENG-13",
        title: option(call, "--title"),
        url: "https://linear.app/acme/issue/ENG-13/new-thing",
        createdAt: "2026-03-02T10:00:05.000Z",
      };
      tracker.created.push(item);
      return out(`✓ Created issue ENG-13: ${item.title}\n${item.url}`);
    },
    "issue link": (call) => {
      tracker.links.push(call.args[3]);
      return out("✓ Linked");
    },
    "issue update": () => out(`✓ Updated issue ENG-12\n${LINEAR_URL}`),
  };
  const answer = (call) => {
    const [first, second, third] = call.args;
    const key =
      second === "comment"
        ? `${first} ${second} ${third}`
        : `${first} ${second}`;
    return commands[key](call);
  };
  return { tracker, answer };
}
