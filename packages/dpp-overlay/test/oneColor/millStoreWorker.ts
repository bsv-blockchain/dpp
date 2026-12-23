// Separate process and storage directory. No access to the mill's SQLite
// handles, wallet answers, network simulator or provider credentials is needed.
import { millStore } from '../../../dpp-protocol/test/oneColor/millStore.js'
import { serve, type Request } from './millStorePort.js'

const service = millStore(process.argv[3])
process.once('disconnect', service.dispose)
process.on('message', async (request: Request) => {
  try { process.send!({ bytes: await serve(service.replica, request) }) }
  catch (error) { process.send!({ error: String(error) }) }
})
process.send!({ signer: service.replica.signer })
