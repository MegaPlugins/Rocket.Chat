import { api } from '@rocket.chat/core-services';

import { isRunningMs } from '../lib/isRunningMs';
import { AnalyticsService } from './analytics/service';
import { BannerService } from './banner/service';
import { CalendarService } from './calendar/service';
import { ImportService } from './import/service';
import { LDAPService } from './ldap/service';
import { MediaService } from './image/service';
import { MessageService } from './messages/service';
import { MeteorService } from './meteor/service';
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
import { FansClubeCapabilitiesService } from './capabilities/service';

export const registerServices = async (): Promise<void> => {
	api.registerService(new AnalyticsService());
	api.registerService(new BannerService());
	api.registerService(new CalendarService());
	api.registerService(new LDAPService());
	api.registerService(new MediaService());
	api.registerService(new MeteorService());
	api.registerService(new RoomService());
	api.registerService(new SAUMonitorService());
	api.registerService(new TeamService());
	api.registerService(new UiKitCoreAppService());
	api.registerService(new PushService());
	api.registerService(new VideoConfService());
	api.registerService(new UploadService());
	api.registerService(new MessageService());
	api.registerService(new TranslationService());
	api.registerService(new SettingsService());
	api.registerService(new ImportService());
	api.registerService(new UserService());

	// FansClube runs a first-party local presence implementation in monolith mode.
	if (!isRunningMs()) {
		const { Authorization } = await import('./authorization/service');
		const { FansClubePresenceService } = await import('./presence/service');

		api.registerService(new Authorization());
		api.registerService(new FansClubePresenceService());
		api.registerService(new FansClubeCapabilitiesService());
	}
};
