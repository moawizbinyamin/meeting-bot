import { AxiosError } from 'axios';
import { GoogleMeetBot } from '../bots/GoogleMeetBot';
import { GoogleMeetSimpleBot } from '../simple/GoogleMeetSimpleBot';
import config from '../config';
import express, { Request, Response } from 'express';
import { createCorrelationId, loggerFactory } from '../util/logger';
import DiskUploader from '../middleware/disk-uploader';
import { getRecordingNamePrefix } from '../util/recordingName';
import { encodeFileNameSafebase64 } from '../util/strings';
import { MeetingJoinParams } from './common';
import { globalJobStore } from '../lib/globalJobStore';

const router = express.Router();

async function runPlaywrightGoogleBot(params: {
  logger: ReturnType<typeof loggerFactory>;
  correlationId: string;
  url: string;
  name: string;
  bearerToken: string;
  teamId: string;
  timezone: string;
  userId: string;
  eventId?: string;
  botId?: string;
}) {
  const { logger, correlationId, url, name, bearerToken, teamId, timezone, userId, eventId, botId } = params;
  const entityId = botId ?? eventId;
  const tempFileId = encodeFileNameSafebase64(`${userId}${entityId}0`);
  const uploader = await DiskUploader.initialize(
    bearerToken,
    teamId,
    timezone,
    userId,
    botId ?? '',
    getRecordingNamePrefix('google'),
    tempFileId,
    logger,
    url,
  );
  await new GoogleMeetBot(logger, correlationId).join({
    url, name, bearerToken, teamId, timezone, userId, eventId, botId, uploader,
  });
}

const joinGoogleMeet = async (req: Request, res: Response) => {
  const {
    bearerToken,
    url,
    name,
    teamId,
    timezone,
    userId,
    eventId,
    botId
  }: MeetingJoinParams = req.body;

  const localSimple = config.simpleBot && config.uploaderType === 'local';

  if (!url || !name || !teamId || !userId) {
    return res.status(400).json({
      success: false,
      error: 'Missing required fields: url, name, teamId, userId'
    });
  }

  if (!localSimple && (!bearerToken || !timezone)) {
    return res.status(400).json({
      success: false,
      error: 'Missing required fields: bearerToken, timezone'
    });
  }

  if (!botId && !eventId) {
    return res.status(400).json({
      success: false,
      error: 'Missing required fields: botId or eventId'
    });
  }

  // Create correlation ID and logger
  const correlationId = createCorrelationId({ teamId, userId, botId, eventId, url });
  const logger = loggerFactory(correlationId, 'google');

  try {
    // Try to add the job to the store
    const jobResult = await globalJobStore.addJob(async () => {
      if (config.simpleBot) {
        const savedPath = await new GoogleMeetSimpleBot(logger).run({ url, name, userId, teamId });
        logger.info('Simple bot finished', { savedPath, userId, teamId, botId });
        return;
      }

      await runPlaywrightGoogleBot({
        logger,
        correlationId,
        url,
        name,
        bearerToken,
        teamId,
        timezone,
        userId,
        eventId,
        botId,
      });
    }, logger);

    if (!jobResult.accepted) {
      return res.status(409).json({
        success: false,
        error: 'Another meeting is currently being processed. Please try again later.',
        data: { userId, teamId, eventId, botId }
      });
    }

    // Job was accepted, return immediate response
    logger.info('Google Meet job accepted and started processing', { userId, teamId });

    return res.status(202).json({
      success: true,
      message: 'Google Meet join request accepted and processing started',
      data: {
        userId,
        teamId,
        eventId,
        botId,
        status: 'processing'
      }
    });

  } catch (error) {
    logger.error('Error setting up Google Meet job:', { userId, teamId, botId, eventId, error });

    if (error instanceof AxiosError) {
      logger.error('axios error', {
        userId,
        teamId,
        botId,
        data: error?.response?.data,
        config: error?.response?.config
      });
    }

    // Return appropriate error response
    const statusCode = error instanceof AxiosError ? (error.response?.status || 500) : 500;

    return res.status(statusCode).json({
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error occurred',
      data: { userId, teamId, eventId, botId }
    });
  }
};

router.post('/join', joinGoogleMeet);

export default router;
