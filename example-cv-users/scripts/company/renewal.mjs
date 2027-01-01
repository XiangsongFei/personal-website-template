// Offline only. Local protected input, no credentials, network or writes.
import {readFileSync} from 'node:fs'
import {anniversary,exhibition} from '../../lib/company/exhibit.mjs'
const [file,action='plan',...extra]=process.argv.slice(2)
const end=Date.parse('2027-01-02T10:55:48+08:00')
if(!file||extra.length||!['plan','render'].includes(action))throw Error('LOCAL_METADATA_REQUIRED')
const {trial,publisher,origin,published,confirmed}=JSON.parse(readFileSync(file,'utf8'))
if(!['https://sites.example-cv.com','https://example-cv.com'].includes(origin)||confirmed!==true||
   Math.floor(publisher.validUntil/1000)!==end/1000||published.team!==false||published.contact!==false||
   published.version!==9||!Number.isSafeInteger(published.at)||published.at>Date.now())throw Error('CHECK_EXISTING_SITE')
const pin={mode:'fictional-text-v1',confirmed:true,origin,approval:publisher.approval,receipt:publisher.receipt,
 publicationId:published.id,epoch:publisher.epoch,version:published.version,issuedAt:Date.now(),expiresAt:anniversary(end)}
if(!exhibition({ECV_VIRTUAL_EXHIBIT:JSON.stringify(pin),ECV_COMPANY_ORIGIN:origin,ECV_REVIEW_MODE:'private-v1',
 ECV_REVIEW_ORGS:trial.org,ECV_REVIEW_TRIAL:JSON.stringify(trial),ECV_VIRTUAL_PUBLISHER:JSON.stringify(publisher)}))
 throw Error('INELIGIBLE_EXHIBITION')
console.log(JSON.stringify(action==='render'?pin:{planOnly:true,version:pin.version,expiresAt:new Date(pin.expiresAt).toISOString(),
  textOnly:true,admission:false,requiresLivePointerAndDecision:true}))
