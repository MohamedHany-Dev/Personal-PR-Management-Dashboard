//! GitHub's REST API, translated into PRFlow's own types.

mod client;
mod dto;

pub use client::{GITHUB_API, GitHubClient, GitHubUser, OpenPullRequests, RateLimit};
