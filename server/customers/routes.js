import {Router} from 'express'
import {createCustomerStore} from './store.js'
import {createCustomerListings} from './listings.js'
import {createCustomerMarket} from './market.js'
import {createMessagePolish} from '../message-polish/service.js'

export function customerRoutes({store,auth,requireStore,now,customers=store?createCustomerStore(store,{now}):null,news,messagePolishSignal}) {
  const router=Router(),listings=customers?createCustomerListings(customers):null
  const market=customers?createCustomerMarket(customers,listings):null
  const complexNames=customers?.db.prepare('SELECT DISTINCT name FROM complexes')
  const polish=customers?createMessagePolish({
    db:store.db,now,signal:messagePolishSignal,currentListings:id=>listings.current(id).listings,
    complexNames:()=>complexNames.pluck().all(),
  }):null
  router.use((req,_res,next)=>/^\/(?:customer|customers)(?:\/|$)/.test(req.path)?next():next('router'))
  router.use((req,res,next)=>['GET','HEAD','OPTIONS'].includes(req.method)?next():auth.sameOrigin(req,res,next))
  router.use(auth.requireSession,requireStore)
  router.get('/customer/settings',(_req,res)=>res.json({...customers.settings(),polish_enabled:polish.enabled}))
  router.get('/customer/home',(_req,res)=>res.json(news.home()))
  router.get('/customer/news',(req,res)=>res.json(news.list(req.query)))
  router.post('/customer/news/:id',(req,res)=>res.json(news.handle(req.params.id,req.body)))
  router.get('/customer/complexes',(_req,res)=>res.json({complexes:listings.complexes()}))
  router.post('/customer/condition-preview',(req,res)=>res.json(listings.preview(req.body)))
  router.get('/customers',(req,res)=>res.json({customers:customers.list(req.query)}))
  router.post('/customers',(req,res)=>res.status(201).json(customers.create(req.body)))
  router.get('/customers/:id',(req,res)=>res.json({customer:customers.detail(req.params.id)}))
  router.patch('/customers/:id',(req,res)=>res.json({customer:customers.patch(req.params.id,req.body),duplicate_phone:customers.duplicatePhones(req.params.id)}))
  router.post('/customers/:id/properties',(req,res)=>res.status(201).json({property:customers.addProperty(req.params.id,req.body)}))
  router.patch('/customers/:id/properties/:pid',(req,res)=>res.json({property:customers.patchProperty(req.params.id,req.params.pid,req.body)}))
  router.delete('/customers/:id/properties/:pid',(req,res)=>res.json(customers.deleteProperty(req.params.id,req.params.pid)))
  router.get('/customers/:id/properties/:pid/market',(req,res)=>res.json(market.current(req.params.id,req.params.pid)))
  router.post('/customers/:id/conditions',(req,res)=>res.status(201).json({condition:customers.addCondition(req.params.id,req.body)}))
  router.patch('/customers/:id/conditions/:cid',(req,res)=>res.json({condition:customers.patchCondition(req.params.id,req.params.cid,req.body)}))
  router.delete('/customers/:id/conditions/:cid',(req,res)=>res.json(customers.deleteCondition(req.params.id,req.params.cid)))
  router.post('/customers/:id/consultations',(req,res)=>res.status(201).json({consultation:customers.addConsultation(req.params.id,req.body)}))
  router.delete('/customers/:id/consultations/:rid',(req,res)=>res.json(customers.deleteConsultation(req.params.id,req.params.rid)))
  router.get('/customers/:id/listings',(req,res)=>res.json(listings.current(req.params.id)))
  router.post('/customers/:id/message-polish',(req,res)=>{
    customers.getCustomer(req.params.id)
    res.status(202).json(polish.start(req.params.id,req.body))
  })
  router.get('/customers/:id/message-polish/:pid',(req,res)=>res.json(polish.read(req.params.id,req.params.pid)))
  router.delete('/customers/:id/message-polish/:pid',(req,res)=>res.json(polish.read(req.params.id,req.params.pid,true)))
  router.post('/customers/:id/sent',(req,res)=>{
    const result=listings.markSent(req.params.id,req.body)
    res.status(result.created?201:200).json(result)
  })
  return router
}
