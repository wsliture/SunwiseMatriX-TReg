import type {Pool} from "pg";
import type {Queue} from "bullmq";
import {indexProject} from "./indexing.js";

type ImportData = {projectId: string; workspacePath: string; sourceVersion?: number; autoStart?: boolean};
type ImportJob = {data: ImportData; attemptsMade: number; opts: {attempts?: number}};

export async function processDocumentImport(db: Pool, queue: Pick<Queue, "add">, job: ImportJob) {
    const {projectId, workspacePath, sourceVersion, autoStart} = job.data;
    const scope = [projectId, workspacePath, sourceVersion];
    // A stable run ID also serves as the BullMQ job ID across import retries.
    const runId = `auto-import-${projectId}-${sourceVersion}`;
    const automatic = autoStart === true && sourceVersion !== undefined;
    try {
        if (automatic) {
            const project = await db.query(
                'select status,source,"workspacePath","sourceVersion" from "Project" where id=$1', [projectId]);
            const current = project.rows[0];
            // The API adds the import job before its project transaction commits.
            if (!current) throw new Error("项目尚未创建");
            if (current.source !== "MANUAL" || current.workspacePath !== workspacePath || current.sourceVersion !== sourceVersion)
                return {ok: true};
            if (current.status === "IMPORTING") {
                await indexProject(db, projectId, workspacePath, [], {initialImport: true});
                // Atomically publish the initial run, project state and its queue event.
                // The conditional update takes the same project row lock as manual starts.
                await db.query(`with imported as (
                    update "Project" set status='GENERATING',"updatedAt"=now()
                    where id=$1 and "workspacePath"=$2 and "sourceVersion"=$3 and source='MANUAL' and status='IMPORTING'
                    returning id,"sourceVersion"
                ), created as (
                    insert into "Phase2Run" (id,"projectId","sourceVersion",status,"autoRetry")
                    select $4,id,"sourceVersion",'QUEUED',true from imported returning id
                )
                insert into "RunEvent" ("runId",type,payload)
                select id,'run.queued',jsonb_build_object('projectId',$1::text,'automatic',true) from created`,
                [...scope, runId]);
            }
            // On a retry after the DB commit, dispatch the same run without re-indexing.
            // Do not resurrect cancelled, finished, manually resumed or superseded runs.
            const pending = await db.query(`select r.id from "Phase2Run" r join "Project" p on p.id=r."projectId"
                where p.id=$1 and p."workspacePath"=$2 and p."sourceVersion"=$3 and p.status='GENERATING'
                and r.id=$4 and r."sourceVersion"=$3 and r.status='QUEUED' and r."attemptCount"=0 and r."currentStage" is null`,
                [...scope, runId]);
            if (pending.rowCount) await queue.add("matrix-phase2", {runId, projectId},
                {jobId: runId, removeOnComplete: 100, removeOnFail: 100});
        } else {
            await indexProject(db, projectId, workspacePath, [], {initialImport: true});
            if (sourceVersion !== undefined) await db.query(
                'update "Project" set status=\'PENDING_GENERATION\',"updatedAt"=now() where id=$1 and "workspacePath"=$2 and "sourceVersion"=$3 and status=\'IMPORTING\'', scope);
        }
    } catch (error) {
        if (sourceVersion !== undefined && job.attemptsMade + 1 >= (job.opts.attempts || 1)) {
            await db.query('update "Project" set status=\'FAILED\',"updatedAt"=now() where id=$1 and "workspacePath"=$2 and "sourceVersion"=$3 and status=\'IMPORTING\'', scope);
            if (automatic) {
                const message = `自动执行入队失败：${error instanceof Error ? error.message : String(error)}`;
                await db.query(`with failed as (
                    update "Phase2Run" r set status='FAILED',"finishedAt"=statement_timestamp() AT TIME ZONE 'UTC',"errorMessage"=$5
                    from "Project" p where r."projectId"=p.id and p.id=$1 and p."workspacePath"=$2 and p."sourceVersion"=$3
                    and p.status='GENERATING' and r.id=$4 and r."sourceVersion"=$3 and r.status='QUEUED'
                    and r."attemptCount"=0 and r."currentStage" is null returning r.id,r."projectId"
                ), marked as (
                    update "Project" p set status='FAILED',"updatedAt"=now() from failed f
                    where p.id=f."projectId" and p.status='GENERATING'
                ) insert into "RunEvent" ("runId",type,payload)
                select id,'run.failed',jsonb_build_object('message',$5::text) from failed`, [...scope, runId, message]);
            }
        }
        throw error;
    }
    return {ok: true};
}
