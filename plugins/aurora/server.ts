import { calendarDay } from '../../src/shared/protocol.js'
import { definePlugin, HttpError } from '../../src/server/sdk.js'

// Store just the most recent light for each person. No streak or location history.
export default definePlugin({
  defaults: {},
  schema: { type: 'object', additionalProperties: false },
  migrations: [`
    CREATE TABLE aurora_lights (
      user_id INTEGER PRIMARY KEY REFERENCES accounts(id),
      day TEXT NOT NULL
    ) STRICT;
  `],
  mount({ routes, storage: { db }, actor, timezone, events }) {
    const list = db.prepare('SELECT user_id FROM aurora_lights WHERE day = ?')
    const light = db.prepare('INSERT INTO aurora_lights(user_id,day) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET day=excluded.day WHERE day<>excluded.day')
    const undo = db.prepare('DELETE FROM aurora_lights WHERE user_id = ? AND day = ?')
    const today = () => calendarDay(new Date(),timezone)
    function sky(id: number, day:string) {
      const lights = list.all(day)
      return {day, mine:lights.some(row => row.user_id===id), theirs:lights.some(row => row.user_id!==id)}
    }
    routes.get('/',async req=>sky(actor(req).id,today()))
    routes.put<{Body:{day:string;lit:boolean}}>('/',{
      config:{rateLimit:{max:30,timeWindow:'1 minute'}},
      schema:{body:{type:'object',additionalProperties:false,required:['day','lit'],
        properties:{day:{type:'string',pattern:'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'},lit:{type:'boolean'}}}}
    },async req=>{
      const day=today()
      if (req.body.day!==day) throw new HttpError(409,'新的一天开始了，请重新点亮。')
      const id=actor(req).id
      if ((req.body.lit?light:undo).run(id,day).changes) events.publish('aurora.changed.v1',{})
      return sky(id,day)
    })
  },
})
