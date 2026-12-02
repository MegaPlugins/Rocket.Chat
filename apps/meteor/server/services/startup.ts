import { api } from '@rocket.chat/core-services';
import { MongoInternals } from 'meteor/mongo';

import { AuthorizationLivechat } from '../../app/livechat/server/roomAccessValidator.internalService';
import { isRunningMs } from '../lib/isRunningMs';
import { AnalyticsService } from './analytics/service';
import { AppsEngineService } from './apps-engine/service';
import { Authorization } from './authorization/service';
import { BannerService } from './banner/service';
import { CalendarService } from './calendar/service';
import { DeviceManagementService } from './device-management/service';
import { FansClubeCapabilitiesService } from './capabilities/service';
import { FansClubePresenceService } from './presence/service';
import { MediaService } from './image/service';
import { ImportService } from './import/service';
import { LDAPService } from './ldap/service';
import { MessageService } from './messages/service';
import { MeteorService } from './meteor/service';
import { NPSService } from './nps/service';
import { OmnichannelAnalyticsService } from './omnichannel-analytics/service';
import { OmnichannelIntegrationService } from './omnichannel-integrations/service';
import { OmnichannelVoipService } from './omnichannel-voip/service';
import { OmnichannelService } from './omnichannel/service';
import { PushService } from './push/service';
import { RoomService } from './room/service';
import { SAUMonitorService } from './sauMonitor/service';
import { SettingsService } from './settings/service';
import { TeamService } from './team/service';
import { TranslationService } from './translation/service';
import { UiKitCoreAppService } from './uikit-core-app/service';
import { UploadService } from './upload/service';
import { UserService } from './user/service';
import { VideoConfService } from './video-conference/service';
import { VoipAsteriskService } from './voip-asterisk/service';

export const registerServices = async (): Promise<void> => {
	const { db } = MongoInternals.defaultRemoteCollectionDriver().mongo;

	api.registerService(new AppsEngineService());
	api.registerService(new AnalyticsService());
	api.registerService(new AuthorizationLivechat());
	api.registerService(new BannerService());
	api.registerService(new CalendarService());
	api.registerService(new LDAPService());
	api.registerService(new MediaService());
	api.registerService(new MeteorService());
	api.registerService(new NPSService());
	api.registerService(new RoomService());
	api.registerService(new SAUMonitorService());
	api.registerService(new VoipAsteriskService(db));
	api.registerService(new OmnichannelService());
	api.registerService(new OmnichannelVoipService());
	api.registerService(new OmnichannelIntegrationService());
	api.registerService(new OmnichannelAnalyticsService());
	api.registerService(new TeamService());
	api.registerService(new UiKitCoreAppService());
	api.registerService(new PushService());
	api.registerService(new DeviceManagementService());
	api.registerService(new VideoConfService());
	api.registerService(new UploadService());
	api.registerService(new MessageService());
	api.registerService(new TranslationService());
	api.registerService(new SettingsService());
	api.registerService(new ImportService());
	api.registerService(new UserService());

	// FansClube replaces the Enterprise presence package with its own local service.
	if (!isRunningMs()) {
		api.registerService(new Authorization());
		api.registerService(new FansClubePresenceService());
		api.registerService(new FansClubeCapabilitiesService());
	}
};
