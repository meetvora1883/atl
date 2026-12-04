// utils/jobManager.js
const { v4: uuidv4 } = require('uuid');

// In-memory job store (use Redis or DB in production)
const jobs = new Map();

function createJob(type, data) {
  const jobId = uuidv4();
  const job = {
    id: jobId,
    type: type, // 'guildCleanup'
    status: 'pending', // pending, running, completed, cancelled, failed
    progress: 0,
    total: 0,
    processed: 0,
    deleted: 0,
    skipped: 0,
    failed: 0,
    currentUser: null,
    currentUsername: null,
    currentAvatar: null,
    eta: null,
    startTime: Date.now(),
    endTime: null,
    data: data,
    cancelled: false,
    logs: []
  };
  jobs.set(jobId, job);
  return job;
}

function getJob(jobId) {
  return jobs.get(jobId);
}

function updateJob(jobId, updates) {
  const job = jobs.get(jobId);
  if (job) {
    Object.assign(job, updates);
    jobs.set(jobId, job);
  }
  return job;
}

function deleteJob(jobId) {
  jobs.delete(jobId);
}

function getAllJobs() {
  return Array.from(jobs.values());
}

module.exports = {
  createJob,
  getJob,
  updateJob,
  deleteJob,
  getAllJobs
};