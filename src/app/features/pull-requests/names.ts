import { Priority, ReviewStatus, Reviewer, ReviewerState } from '../../core/models';

/** Most urgent first. */
export const PRIORITIES: readonly { id: Priority; name: string }[] = [
  { id: 'critical', name: 'Critical' },
  { id: 'high', name: 'High' },
  { id: 'medium', name: 'Medium' },
  { id: 'low', name: 'Low' },
  { id: 'none', name: 'None' },
];

export const REVIEW_STATUSES: readonly { id: ReviewStatus; name: string }[] = [
  { id: 'pending', name: 'Review pending' },
  { id: 'commented', name: 'Commented' },
  { id: 'changes_requested', name: 'Changes requested' },
  { id: 'approved', name: 'Approved' },
];

const REVIEWER_TEXT: Record<ReviewerState, string> = {
  requested: 'was asked to review',
  approved: 'approved',
  changes_requested: 'asked for changes',
  commented: 'commented',
  dismissed: 'had their review dismissed',
};

/** Such as "bob approved". */
export function describeReviewer(reviewer: Reviewer): string {
  return `${reviewer.login} ${REVIEWER_TEXT[reviewer.state]}`;
}
