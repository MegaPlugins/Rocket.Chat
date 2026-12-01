import { hashLoginToken } from '@rocket.chat/account-utils';
import { Users, Uploads } from '@rocket.chat/models';
import { Cookies } from 'meteor/ostrio:cookies';
import { WebApp } from 'meteor/webapp';

import { FileUpload } from './FileUpload';
import { externalStore, FansClubeMediaService } from './FansClubeMediaService';

const mediaCookies = new Cookies();

WebApp.connectHandlers.use(FileUpload.getPath(), async (req, res, next) => {
	const match = /^\/([^\/]+)\/(.*)/.exec(req.url || '');

	if (match?.[1]) {
		const file = await Uploads.findOneById(match[1]);

		if (file) {
			if (file.store === externalStore) {
				res.setHeader('Cache-Control', 'no-store, private');
				res.setHeader('Referrer-Policy', 'no-referrer');
				res.setHeader('Content-Security-Policy', "default-src 'none'");
				try {
					if (req.method !== 'GET') { res.writeHead(405); return res.end(); }
					const query = new URL(req.url || '/', 'https://chat.biogratis.com').searchParams;
					const uid = req.headers['x-user-id'] || query.get('rc_uid') || (req.headers.cookie && mediaCookies.get('rc_uid', req.headers.cookie));
					const token = req.headers['x-auth-token'] || query.get('rc_token') || (req.headers.cookie && mediaCookies.get('rc_token', req.headers.cookie));
					if (typeof uid !== 'string' || typeof token !== 'string' || !uid || !token ||
						!(await Users.findOneByIdAndLoginToken(uid, hashLoginToken(token), { projection: { _id: 1 } }))) {
						res.writeHead(403); return res.end();
					}
					const url = await FansClubeMediaService.download(uid, file._id);
					res.setHeader('Location', url);
					res.writeHead(302);
					return res.end();
				} catch {
					res.writeHead(404); return res.end();
				}
			}

			if (!(await FileUpload.requestCanAccessFiles(req, file))) {
				res.writeHead(403);
				return res.end();
			}

			res.setHeader('Content-Security-Policy', "default-src 'none'");
			res.setHeader('Cache-Control', 'max-age=31536000');
			return FileUpload.get(file, req, res, next);
		}
	}

	res.writeHead(404);
	res.end();
});
