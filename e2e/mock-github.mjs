// A stand-in for the parts of GitHub's REST API that PRFlow reads. It serves made-up data on this PC only.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

export async function startGitHub() {
  const github = {
    token: 'github_pat_made_up_for_the_end_to_end_test',
    user: { id: 1, login: 'mona', name: 'Mona Lisa', type: 'User' },
    repositories: [],
    pullRequests: [],
    /** Which repositories the token covers. */
    covers: () => true,
    /** Ids of organizations with single sign-on that the token is not authorized for. */
    leftOut: [],
    /** Every request that came in: its path, whether the token was right, and the answer's status. */
    requests: [],
    /** Small, so that every list has to be paged. */
    pageSize: 2,
    /** How long every answer takes, in milliseconds. */
    delay: 0,
    /** Drops every connection, like a PC without internet. */
    isDown: false,
  };

  const server = createServer(async (request, response) => {
    if (github.delay) await new Promise((resolve) => setTimeout(resolve, github.delay));
    if (github.isDown) {
      request.socket.destroy();
      return;
    }
    const url = new URL(request.url, github.url);
    const authorized = request.headers.authorization === `Bearer ${github.token}`;
    const {
      status,
      body,
      headers = {},
    } = authorized ? answer(github, url, request.headers) : { status: 401, body: { message: 'Bad credentials' } };
    github.requests.push({ path: url.pathname, authorized, status });
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(5000 - github.requests.length),
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3000),
      ...headers,
    });
    response.end(status === 304 ? undefined : JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  github.url = `http://127.0.0.1:${server.address().port}/`;
  github.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return github;
}

function answer(github, url, headers) {
  const [root, owner, name, , number, part] = url.pathname.slice(1).split('/');
  if (url.pathname === '/user') return { status: 200, body: github.user };
  if (url.pathname === '/user/repos') {
    const listed = paged(github, url, github.repositories.filter(github.covers));
    if (github.leftOut.length)
      listed.headers['x-github-sso'] = `partial-results; organizations=${github.leftOut.join(',')}`;
    return listed;
  }
  if (root !== 'repos') return NOT_FOUND;

  const inRepository = github.pullRequests.filter((pr) => pr.base.repo.full_name === `${owner}/${name}`);
  if (!number) {
    if (!github.repositories.some((repo) => repo.full_name === `${owner}/${name}`)) return NOT_FOUND;
    const open = inRepository.filter((pr) => pr.state === 'open').map(withoutReviews);
    const listed = paged(github, url, open);
    const etag = `"${createHash('sha256').update(JSON.stringify(listed)).digest('hex')}"`;
    return headers['if-none-match'] === etag
      ? { status: 304, headers: { etag } }
      : { ...listed, headers: { ...listed.headers, etag } };
  }
  const pr = inRepository.find((candidate) => String(candidate.number) === number);
  if (!pr) return NOT_FOUND;
  return part === 'reviews' ? paged(github, url, pr.reviews) : { status: 200, body: withoutReviews(pr) };
}

const NOT_FOUND = { status: 404, body: { message: 'Not Found' } };

function withoutReviews({ reviews, ...pr }) {
  return pr;
}

function paged({ pageSize }, url, items) {
  const page = Number(url.searchParams.get('page') ?? 1);
  const next = new URL(url);
  next.searchParams.set('page', String(page + 1));
  return {
    status: 200,
    body: items.slice((page - 1) * pageSize, page * pageSize),
    headers: page * pageSize < items.length ? { link: `<${next}>; rel="next"` } : {},
  };
}

export const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

const account = (login) => ({ login, type: login.endsWith('[bot]') ? 'Bot' : 'User' });

export function repository(id, fullName, more = {}) {
  const [owner, name] = fullName.split('/');
  return { id, name, full_name: fullName, owner: account(owner), private: true, archived: false, ...more };
}

export const label = (name, color) => ({ name, color, default: false, description: null });

export function pullRequest(id, repo, number, title, { author, requested = [], reviews = [], ...more }) {
  return {
    id,
    number,
    title,
    html_url: `https://github.com/${repo.full_name}/pull/${number}`,
    state: 'open',
    draft: false,
    user: account(author),
    created_at: hoursAgo(48),
    updated_at: hoursAgo(5),
    closed_at: null,
    merged_at: null,
    head: { ref: `change-${number}` },
    base: { ref: 'main', repo },
    labels: [],
    requested_reviewers: requested.map(account),
    requested_teams: [],
    reviews: reviews.map(([login, state, hours], index) => ({
      id: id * 100 + index,
      user: account(login),
      state,
      submitted_at: hoursAgo(hours),
    })),
    ...more,
  };
}
