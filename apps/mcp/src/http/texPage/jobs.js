/**
 * A chat's background jobs for its Tex page live in `packages/shared/src/texContract/pageJobs.cjs`, which Tex's
 * own page code (`texStore/pageLive.js`) imports too; re-exported here so the page's routes are unchanged.
 */
export { SLOTS, EARLIER_SHOWN, readJob, jobSummary, jobDetail, slotsOf, dayOf, jobsOverview, fetchPageJobs, steerPageJob, answerPageAsk, tellCheckInTimes } from "../../../../../packages/shared/src/texContract/pageJobs.cjs";
