import { BannerModule } from '../modules/core-apps/banner.module';
import { MentionModule } from '../modules/core-apps/mention.module';
import { VideoConfModule } from '../modules/core-apps/videoconf.module';
import { registerCoreApp } from '../services/uikit-core-app/service';

// Rocket.Chat Cloud announcements and its NPS survey are not part of FansClube.
registerCoreApp(new BannerModule());
registerCoreApp(new VideoConfModule());
registerCoreApp(new MentionModule());
