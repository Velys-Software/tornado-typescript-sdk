/**
 * Request and response types of the Tornado API.
 *
 * Field names follow the wire format (snake_case) so that they match the
 * documentation at https://docs.tornadoapi.io one to one. Response fields that
 * the documentation describes as optional, absent or nullable are typed
 * `?: T | null`.
 */

// ---------------------------------------------------------------------------
// Shared enumerations
// ---------------------------------------------------------------------------

/** Job status, as returned by `GET /jobs/{id}` and `GET /jobs`. */
export type JobStatus =
  | 'Pending'
  | 'Processing'
  | 'Completed'
  | 'Failed'
  | 'Warning'
  | 'Skipped'
  | 'Cancelled'
  | 'CancelledByAdmin';

/** Final statuses: the job will not change any more. */
export type TerminalJobStatus = Exclude<JobStatus, 'Pending' | 'Processing'>;

/**
 * Status filter accepted by `GET /jobs`. The API trims and lower-cases the
 * value, so the `JobStatus` spellings are accepted too.
 */
export type JobStatusFilter =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'warning'
  | 'skipped'
  | 'cancelled'
  | 'cancelled_by_admin'
  | JobStatus;

/** `error` for technical failures, `warning` for content refusals and skips. */
export type JobErrorType = 'error' | 'warning';

/**
 * Progress label for display. New labels can be added by the API; use
 * `status` to decide what to do with a job.
 */
export type JobStep =
  | 'Queued'
  | 'Queued (account concurrency limit)'
  | 'Queued (organization concurrency limit)'
  | 'Paused'
  | 'Starting'
  | 'Starting Download'
  | 'Waiting for download slot'
  | 'Waiting for download capacity'
  | 'Downloading'
  | 'Muxing'
  | 'Muxing+Uploading'
  | 'Uploading'
  | 'Finished'
  | 'Failed'
  | 'Warning'
  | 'Skipped'
  | 'Cancelled'
  | (string & {});

/**
 * Stable, machine-readable class of a job outcome. Set only when the cause was
 * established with certainty. Branch on it rather than on the text of `error`.
 */
export type FailureKind =
  // Content verdicts (status Warning)
  | 'geo_blocked'
  | 'private'
  | 'members_only'
  | 'premium_only'
  | 'age_restricted'
  | 'deleted_by_uploader'
  | 'copyright_takedown'
  | 'policy_violation'
  | 'account_terminated'
  | 'live_upcoming'
  | 'sign_in_required'
  | 'clip_out_of_range'
  // Storage destination refusals (status Failed)
  | 'destination_permission'
  | 'destination_not_found'
  | 'destination_credentials'
  | 'destination_billing'
  // Account refusals after submission (status Failed)
  | 'budget_paused'
  | 'key_paused'
  | 'subscription_suspended'
  | 'api_key_revoked'
  | (string & {});

/** Where a failure was established. Informational, and other values exist: branch on `kind`. */
export type FailureDetectedBy = 'precheck' | 'destination' | 'worker' | (string & {});

/** Download path that delivered a file. */
export type DownloadStrategy =
  | 'primary'
  | 'primary_alt'
  | 'fallback_1'
  | 'fallback_2'
  | 'fallback_3'
  | 'other'
  | (string & {});

/** Details of a typed verdict, present when `failure_kind` is set. */
export interface JobFailure {
  /** Same value as `failure_kind`. */
  kind: FailureKind;
  /** Same text as the job's `error`. */
  message: string;
  detected_by: FailureDetectedBy;
  /** `geo_blocked` only: ISO country codes where the video is available. */
  allowed_countries?: string[];
  /** `geo_blocked` only: ISO country codes where the video is blocked. */
  blocked_countries?: string[];
  /** `live_upcoming` only: scheduled start, Unix seconds UTC. */
  scheduled_start_unix?: number;
}

// ---------------------------------------------------------------------------
// Job options
// ---------------------------------------------------------------------------

/** Output container. Video: mp4, mkv, webm, mov. Audio: m4a, mp3, ogg, opus. */
export type OutputFormat = 'mp4' | 'mkv' | 'webm' | 'mov' | 'm4a' | 'mp3' | 'ogg' | 'opus';

/** Video codec. `copy` keeps the source stream without re-encoding. */
export type VideoCodec = 'copy' | 'h264' | 'h265' | 'hevc' | 'vp9' | 'vp8';

/** Audio codec. `copy` keeps the source stream without re-encoding. */
export type AudioCodec = 'copy' | 'aac' | 'opus' | 'mp3' | 'vorbis';

/** Quality preset; overrides `video_quality`. */
export type QualityPreset = 'highest' | 'high' | 'medium' | 'low' | 'lowest';

/** Resolution preference, expressed on the shorter dimension. */
export type MaxResolution =
  | 'best'
  | 'lowest'
  | '2160'
  | '1440'
  | '1080'
  | '720'
  | '480'
  | '360'
  | '240'
  | '144';

/** Provider of a saved storage destination. `blob` is Azure Blob Storage. */
export type StorageProvider = 's3' | 'blob' | 'gcs' | 'oss';

/** Inline S3-compatible credentials (AWS S3, Cloudflare R2, MinIO, ...). */
export interface S3InlineStorage {
  provider: 's3';
  /** For example `https://s3.us-east-1.amazonaws.com`. */
  endpoint: string;
  bucket: string;
  /** AWS region, or `auto` for R2. */
  region: string;
  access_key: string;
  secret_key: string;
  folder_prefix?: string;
  /** Top-level folder. Server default: `videos`. */
  base_folder?: string;
}

/** Inline Azure Blob Storage credentials. Provide `account_key` or `sas_token`. */
export interface BlobInlineStorage {
  provider: 'blob';
  account_name: string;
  container: string;
  /** Base64 account key. Takes precedence over `sas_token` when both are set. */
  account_key?: string;
  sas_token?: string;
  folder_prefix?: string;
  base_folder?: string;
}

/** Inline Google Cloud Storage credentials. */
export interface GcsInlineStorage {
  provider: 'gcs';
  project_id: string;
  bucket: string;
  /** The full service account JSON, as a string. */
  service_account_json: string;
  folder_prefix?: string;
  base_folder?: string;
}

/** Inline Alibaba Cloud OSS credentials. */
export interface OssInlineStorage {
  provider: 'oss';
  /** For example `https://oss-cn-hangzhou.aliyuncs.com`. */
  endpoint: string;
  bucket: string;
  access_key_id: string;
  access_key_secret: string;
  folder_prefix?: string;
  base_folder?: string;
}

/** Inline storage credentials for a single job. */
export type InlineStorage = S3InlineStorage | BlobInlineStorage | GcsInlineStorage | OssInlineStorage;

/** One excerpt of a multi-clip job. Times are seconds, `MM:SS` or `HH:MM:SS`. */
export interface ClipRange {
  clip_start: string;
  clip_end: string;
}

/** Body of `POST /jobs`. Only `url` is required. */
export interface CreateJobParams {
  /**
   * Video, episode or show URL. A genuine YouTube playlist (`list=PL…`,
   * `UU…`, `OL…`), a YouTube channel URL or a Spotify show creates a whole
   * batch, not a single job.
   */
  url: string;
  /** Default `mp4`, or `m4a` when `audio_only` is true. */
  format?: OutputFormat;
  /** Default `copy`. */
  video_codec?: VideoCodec;
  /** Default `copy`, with automatic fallback to `aac` if incompatible. */
  audio_codec?: AudioCodec;
  /** Bitrate when transcoding: `64k`, `128k`, `192k`, `256k`, `320k`. Default `192k`. */
  audio_bitrate?: string;
  /** CRF 0-51, lower is better. Used only when `video_codec` is not `copy`. Default 23. */
  video_quality?: number;
  /** File name without extension. Max 255 characters; no `..`, `/`, `\` or null bytes. */
  filename?: string;
  /** Folder prefix. Max 200 characters; no `..`; must not start with `/` or `\`. */
  folder?: string;
  /** URL that receives the job's webhooks. */
  webhook_url?: string;
  /** Extract the audio track only. */
  audio_only?: boolean;
  download_subtitles?: boolean;
  /** Currently produces a thumbnail for Spotify only; do not rely on it for YouTube. */
  download_thumbnail?: boolean;
  quality_preset?: QualityPreset;
  max_resolution?: MaxResolution;
  /** Clip start: `HH:MM:SS`, `MM:SS` or seconds. Exclusive with `clips`. */
  clip_start?: string;
  /** Clip end: must be greater than `clip_start`. Exclusive with `clips`. */
  clip_end?: string;
  /** 1 to 100 ranges delivered as separate files by one job (`clip_files`). */
  clips?: ClipRange[];
  live_recording?: boolean;
  live_from_start?: boolean;
  /** Maximum recording duration in seconds. */
  max_duration?: number;
  wait_for_video?: boolean;
  /** Send `progress` webhooks while processing. */
  enable_progress_webhook?: boolean;
  /** Inline storage credentials. Mutually exclusive with `storage_provider`. */
  storage?: InlineStorage;
  /** Use one of your saved destinations. Mutually exclusive with `storage`. */
  storage_provider?: StorageProvider;
  /** Spotify show batches only: create the batch paused. */
  paused?: boolean;
  /**
   * Netscape `cookies.txt` export of an age-verified YouTube account, for an
   * age-restricted single YouTube video only (64 KiB max).
   */
  cookies?: string;
}

/** `POST /jobs` response for a single video. */
export interface CreateJobSingleResponse {
  job_id: string;
  /** Present when a requested conversion will not be applied; the file is still delivered. */
  reencoding_notice?: string | null;
}

/** An episode of a Spotify show batch. */
export interface ShowEpisode {
  job_id: string;
  url: string;
  title?: string | null;
  description?: string | null;
  release_date?: string | null;
}

/** `POST /jobs` response for a Spotify show. */
export interface CreateJobShowBatchResponse {
  batch_id: string;
  total_episodes: number;
  paused: boolean;
  episodes: ShowEpisode[];
  /** Legacy list of the episode job IDs. */
  episode_jobs: string[];
  /** Present when a requested conversion will not be applied; the file is still delivered. */
  reencoding_notice?: string | null;
}

/** `POST /jobs` response for a YouTube playlist or channel. */
export interface CreateJobPlaylistBatchResponse {
  batch_id: string;
  total_videos: number;
  video_jobs: string[];
  /** Channel URLs only. */
  channel_id?: string;
  /** Channel URLs only. */
  playlist_id?: string;
  /** Present when a requested conversion will not be applied; the file is still delivered. */
  reencoding_notice?: string | null;
}

/**
 * `POST /jobs` response. Narrow it with `'job_id' in response`,
 * `'total_episodes' in response` or `'total_videos' in response`.
 */
export type CreateJobResponse =
  | CreateJobSingleResponse
  | CreateJobShowBatchResponse
  | CreateJobPlaylistBatchResponse;

// ---------------------------------------------------------------------------
// Job
// ---------------------------------------------------------------------------

/** One delivered file of a multi-clip job. */
export interface ClipFile {
  clip_start: string;
  clip_end: string;
  s3_key: string;
  s3_url: string | null;
  file_size: number;
}

/**
 * The delivered file does not start at the beginning of the video, because the
 * first part of a live replay could not be retrieved.
 */
export interface ContentNotice {
  code: 'beginning_unavailable' | (string & {});
  /** English sentence for humans. */
  message: string;
  /** Estimated position in the video, in seconds, at which the file starts. */
  estimated_start_seconds: number;
  first_served_segment: number;
  /** Measured duration of the file, when only the end of the replay was available. */
  delivered_seconds?: number;
  /** Duration announced by the source, in seconds. Present with `delivered_seconds`. */
  source_duration_seconds?: number;
}

/**
 * A job, as returned by `GET /jobs/{id}`.
 *
 * Pending and Processing jobs carry only the base fields (`id`, `url`,
 * `status`, `s3_url`, `subtitle_url`, `error`, `error_type`, `step`,
 * `created_at`). The other fields appear once the job is persisted; fields
 * without a value are omitted.
 */
export interface Job {
  id: string;
  url: string;
  status: JobStatus;
  /** Signed download URL, when Completed. Use it unchanged, query string included. */
  s3_url?: string | null;
  subtitle_url?: string | null;
  thumbnail_url?: string | null;
  error?: string | null;
  error_type?: JobErrorType | null;
  failure_kind?: FailureKind | null;
  failure?: JobFailure | null;
  step?: JobStep | null;
  title?: string | null;
  description?: string | null;
  /** ISO 8601. */
  release_date?: string | null;
  folder?: string | null;
  requested_quality?: string | null;
  /** Delivered resolution, for example `1080p`. Null for audio-only jobs. */
  actual_quality?: string | null;
  batch_id?: string | null;
  /** Multi-clip jobs, once delivered. The top-level `s3_url` is the first clip. */
  clip_files?: ClipFile[] | null;
  /** Completed jobs whose file does not start at the beginning of the video. */
  content_notice?: ContentNotice | null;
  /** Present when a requested conversion was not applied; the file was still delivered. */
  reencoding_notice?: string | null;
  download_speed_mbps?: number | null;
  upload_speed_mbps?: number | null;
  extract_duration_ms?: number | null;
  download_duration_ms?: number | null;
  mux_duration_ms?: number | null;
  upload_duration_ms?: number | null;
  total_duration_ms?: number | null;
  precheck_duration_ms?: number | null;
  io_wait_ms?: number | null;
  cpu_wait_ms?: number | null;
  upload_wait_ms?: number | null;
  subtitle_duration_ms?: number | null;
  file_move_ms?: number | null;
  /** Bytes. For a multi-clip job, the sum of all clips. */
  file_size?: number | null;
  native_video_codec?: string | null;
  native_audio_codec?: string | null;
  download_strategy?: DownloadStrategy | null;
  cascade_total_attempts?: number | null;
  download_retries?: number | null;
  upload_retries?: number | null;
  queue_wait_ms?: number | null;
  /** Present when `webhook_url` was set. */
  webhook_status?: string | null;
  /** Mentioned by the webhook documentation; its type is not documented. */
  webhook_attempts?: unknown;
  /** Mentioned by the webhook documentation; its type is not documented. */
  webhook_last_error?: unknown;
  /** Milliseconds since epoch. */
  created_at?: number | null;
  /** Milliseconds since epoch. */
  finished_at?: number | null;

  // Request parameters echoed back on completed jobs.
  format?: string | null;
  video_codec?: string | null;
  audio_codec?: string | null;
  audio_bitrate?: string | null;
  video_quality?: number | null;
  filename?: string | null;
  audio_only?: boolean | null;
  download_subtitles?: boolean | null;
  download_thumbnail?: boolean | null;
  quality_preset?: string | null;
  max_resolution?: string | null;
  clip_start?: string | null;
  clip_end?: string | null;
  live_recording?: boolean | null;
  live_from_start?: boolean | null;
  max_duration?: number | null;
  wait_for_video?: boolean | null;
  enable_progress_webhook?: boolean | null;
}

/** A job as listed by `GET /jobs`. */
export interface JobListItem {
  id: string;
  url: string;
  status: JobStatus;
  s3_key?: string | null;
  error?: string | null;
  error_type?: JobErrorType | null;
  failure_kind?: FailureKind | null;
  failure?: JobFailure | null;
  step?: JobStep | null;
  /** Present when the job was created by a playlist, channel, show or bulk request. */
  batch_id?: string | null;
  /** Milliseconds since epoch. */
  created_at?: number | null;
  /** Milliseconds since epoch. */
  finished_at?: number | null;
  file_size?: number | null;
  /** Completed jobs whose file does not start at the beginning of the video. */
  content_notice?: ContentNotice | null;
  /** Present when a requested conversion was not applied; the file was still delivered. */
  reencoding_notice?: string | null;
}

/** Query of `GET /jobs`. */
export interface ListJobsParams {
  /** Default 20. Values above 100 are capped at 100; zero or negative returns 400. */
  limit?: number;
  /** Default 0. */
  offset?: number;
  status?: JobStatusFilter;
}

/** `GET /jobs` response. Newest first. */
export interface ListJobsResponse {
  jobs: JobListItem[];
  /** Matching jobs before pagination. */
  total: number;
  limit: number;
  offset: number;
}

/** `DELETE /jobs/{id}` response. */
export interface CancelJobResponse {
  message: string;
  job_id: string;
  /** `cancelled`: dropped from the queue. `cancelling`: the worker stops at its next checkpoint. */
  status: 'cancelled' | 'cancelling' | (string & {});
}

/** `POST /jobs/{id}/retry` response. */
export interface RetryJobResponse {
  /** ID of the new job. */
  job_id: string;
  original_job_id: string;
  message: string;
  /** Present when a requested conversion will not be applied; the file is still delivered. */
  reencoding_notice?: string | null;
}

/** Body of `DELETE /jobs/{id}/file`. */
export interface DeleteJobFileParams {
  /**
   * For jobs created with inline S3-compatible storage: the original
   * `storage` block, with credentials allowed to delete. Omit it for a job
   * delivered to a saved destination.
   */
  storage?: InlineStorage;
}

/** `DELETE /jobs/{id}/file` response. */
export interface DeleteJobFileResponse {
  message: string;
  job_id: string;
  /** Single-file jobs only. */
  deleted_key?: string;
  /** Multi-clip jobs only. */
  deleted_files?: number;
}

// ---------------------------------------------------------------------------
// Bulk
// ---------------------------------------------------------------------------

/** One item of a bulk request. */
export interface BulkJobItem {
  url: string;
  /** Defaults to the source title. */
  filename?: string;
}

/** Body of `POST /jobs/bulk`. The options apply to every job. */
export interface CreateBulkJobsParams {
  /** Up to 100 items. A string is shorthand for `{ url }`. */
  jobs: Array<BulkJobItem | string>;
  folder?: string;
  /** Default `mp4` on this route, including for `audio_only`: set `m4a` explicitly. */
  format?: OutputFormat;
  video_codec?: VideoCodec;
  audio_codec?: AudioCodec;
  /** Integer kbps from `8k` to `512k`, for example `128k`. */
  audio_bitrate?: string;
  video_quality?: number;
  audio_only?: boolean;
  download_subtitles?: boolean;
  download_thumbnail?: boolean;
  quality_preset?: QualityPreset;
  max_resolution?: MaxResolution;
  clip_start?: string;
  clip_end?: string;
  live_recording?: boolean;
  live_from_start?: boolean;
  max_duration?: number;
  wait_for_video?: boolean;
  /** Shared by all jobs; each job sends its own webhook. */
  webhook_url?: string;
}

/** `POST /jobs/bulk` response. */
export interface CreateBulkJobsResponse {
  /** Grouping reference only: it is not a `GET /batch/{id}` resource. */
  batch_id: string;
  /** Jobs accepted. Compare with the submitted count: it can be smaller. */
  total_jobs: number;
  job_ids: string[];
  /**
   * Positions in the submitted `jobs` (from 0) of the items that could not be
   * queued; submit them again. Absent when every item was accepted.
   */
  rejected_jobs?: number[];
  /** Present when a requested conversion will not be applied; the file is still delivered. */
  reencoding_notice?: string | null;
}

// ---------------------------------------------------------------------------
// Batches (YouTube playlists and channels, Spotify shows)
// ---------------------------------------------------------------------------

/** `completed`: no failure and no skip. `finished`: done, with failures or skips. */
export type BatchStatus = 'paused' | 'processing' | 'completed' | 'finished';

/** `GET /batch/{id}` response. */
export interface Batch {
  id: string;
  /** Playlist, channel or show URL (historical field name). */
  show_url: string;
  status: BatchStatus;
  folder?: string | null;
  total_episodes: number;
  completed_episodes: number;
  failed_episodes: number;
  skipped_episodes?: number;
  episode_jobs: string[];
}

/** One rename of `PATCH /batch/{id}/jobs`. */
export interface BatchRename {
  job_id: string;
  /** New file name without extension. */
  filename: string;
}

/** `PATCH /batch/{id}/jobs` response. A 200 can carry partial errors. */
export interface RenameBatchJobsResponse {
  updated: number;
  errors: string[];
}

/** `POST /batch/{id}/start` response. */
export interface StartBatchResponse {
  batch_id: string;
  /** Jobs newly started by this call; can be zero on a repeated start. */
  started_jobs: number;
  status: string;
}

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

/** `POST /metadata` response. Any field can be null. */
export interface Metadata {
  title?: string | null;
  /** Seconds. */
  duration?: number | null;
  width?: number | null;
  height?: number | null;
  /** Platform name, for example `YouTube`. */
  extractor?: string | null;
  uploader?: string | null;
  thumbnail?: string | null;
  description?: string | null;
  view_count?: number | null;
  like_count?: number | null;
  /** `YYYYMMDD`. */
  upload_date?: string | null;
  /** Source estimate in bytes; not a bound on the output size. */
  filesize_approx?: number | null;
}

/** `POST /is-short` response. */
export interface IsShortResponse {
  /** `true` when height > width. */
  is_short: boolean;
  video_type: 'short' | 'video' | 'live';
  width: number | null;
  height: number | null;
  /** height / width. */
  aspect_ratio: number | null;
  /** Informational only. */
  duration_seconds: number | null;
}

/** `GET /spotify/show/{id}/hasVideo` response. */
export interface SpotifyShowHasVideoResponse {
  show_id: string;
  has_video: boolean;
  episodes_scanned: number;
  total_episodes: number;
  /** When false, `has_video: false` only covers the inspected portion. */
  determinate: boolean;
  /** Served from the 24-hour cache (not billed). */
  cached: boolean;
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

/** `GET /usage` response. Field presence depends on the key's configuration. */
export interface Usage {
  client_name: string;
  usage_count: number;
  /** Cumulative transferred volume, decimal GB. */
  storage_usage_gb: number;
  storage_reserved_gb?: number;
  storage_effective_usage_gb?: number;
  /** Unix seconds. */
  billing_period_start?: number;
  /** Unix seconds. */
  billing_period_end?: number;
  current_period_usage_gb?: number;
  billing_error?: string;
  storage_limit_gb?: number;
  storage_limit_bytes?: number;
  storage_remaining_gb?: number;
  max_resolution_limit?: string;
  max_duration_limit_seconds?: number;
  max_filesize_limit_bytes?: number;
  /** MiB, despite the name. */
  max_filesize_limit_mb?: number;
  /** Marketplace callers only. */
  note?: string;
}
