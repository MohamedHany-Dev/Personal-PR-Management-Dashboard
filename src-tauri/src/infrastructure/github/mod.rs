//! GitHub's REST API, translated into PRFlow's own types.

mod client;
mod dto;

pub use client::{Avatar, GITHUB_API, GitHubClient, GitHubUser, Listing, RateLimit, ReviewList};
