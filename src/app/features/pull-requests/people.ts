import { PullRequest } from '../../core/models';

export interface Person {
  login: string;
  count: number;
  repositoryCount: number;
}

/** Everyone with an open pull request, busiest first. GitHub logins ignore case. */
export function peopleWithOpenPrs(prs: readonly PullRequest[]): Person[] {
  const people = new Map<string, { login: string; count: number; repositories: Set<number> }>();
  for (const pr of prs) {
    if (pr.author === null) continue;
    const key = pr.author.toLowerCase();
    const person = people.get(key) ?? { login: pr.author, count: 0, repositories: new Set<number>() };
    person.count++;
    person.repositories.add(pr.repositoryId);
    people.set(key, person);
  }
  return [...people.values()]
    .map(({ login, count, repositories }) => ({ login, count, repositoryCount: repositories.size }))
    .sort((a, b) => b.count - a.count || a.login.localeCompare(b.login));
}
