# Plan for one product you sell

Pick one item. When someone scans its label, what question should the page answer? Start with that question before choosing software. You can do this on paper.

## Try one product

A cycling shop sells second-hand jerseys. A customer asks, “Was the zip replaced or just repaired?” The shop’s record says only “repair”. The right first step is to ask the workshop what it recorded. Publishing the same incomplete answer will not tell the customer more.

| Decision | How the shop could handle it |
|---|---|
| What can the customer see? | The jersey’s materials, care instructions and date and type of repair when known. Keep previous owners’ details and receipts private. |
| Who supplies each fact? | The maker supplies materials. The workshop supplies its own signed account of the work. The shop manager checks the information before publishing it. |
| Why use a blockchain? | A second buyer can check an earlier record even after the sales listing changes. If all customers need is a washing guide, a web page may be enough. [Compare costs and benefits](what-the-ledger-adds.md). |
| What does it cost? | Count the first publication, later changes and separate repair records. Add the provider’s charges, label printing, storage and staff time to [transaction fees](what-the-ledger-adds.md#what-it-costs). |
| What if we change provider? | Keep a copy of the signed records and evidence. Check who can approve the next change and who keeps the label address working. [Practise a move](../operate/export-import-recovery.md). |

**Try it with a colleague.** Use [the fictional jersey](https://dpp.bsvblockchain.tech/example/textiles?item=jersey). Ask them to find the repair and explain exactly what it tells them. For your own example, have a colleague check that private details stay hidden and ask the workshop to correct one mistake. Write down who handles missing details before printing labels.

**Give the developer one example.** Write down the model, two serial numbers and the details you want customers to see. Ask them to [make two test passports](connect-your-catalogue.md). Correct the first one and check that the second stays the same. Use fictional data for this exercise.

If you decide to proceed, [check what information is available](../profiles/reviewing-readiness.md) and complete the [planning form](#your-platform-brief). The five sections below cover what the business and the people building the app need to agree on.

## Before you start

| Input | Source |
|---|---|
| Product goals | Your organisation's business and delivery teams |
| Decision makers | People responsible for scope, data access and services |
| Software | No installation needed |

Work through the five decisions below, then complete the brief with your team.

## 1. Define what your platform will do

Circle the rows that apply to your first product. A shop that only displays an existing history can start with the first row.

| What you want to do | What to arrange |
|---|---|
| Show the history to a customer | A page that opens from the label, a source for the records and a way to [explain a missing result](../learn/evidence-and-freshness.md#the-four-answers). |
| Create a passport and correct it later | A unique product number, the details to display, people allowed to make changes and a provider that accepts your records. Agree who pays to publish and keeps the evidence. |
| Let a workshop record repairs | Decide which workshops you recognise. Agree how they [sign and store their own statements](../packages/add-a-claim.md#follow-a-repair) and who can correct an error. |
| Hand responsibility to another business | Agree [who can approve the next change](../learn/custody.md), how the recipient accepts and who keeps that acceptance. |
| Run services for others | Publish the access rules, agree support hours and [practise restoring the service](../operate/export-import-recovery.md) after a failure. |

## 2. Choose the product data and users

1. List each detail the customer will see. For the jersey, the maker might supply the fibre content and the workshop the repair date. Name the person who checks each detail and where they can find the original. A [profile](../profiles/README.md) is the set of rules that your software uses to check these fields.
2. List what must stay private. Decide who can see the original workshop receipt, where to store it and how long to keep it. A public reference to a file cannot replace the file or control access to it.
3. List who may read, change or sign each record. Someone who can sign in to the shop’s app might be allowed to view a receipt but have no authority to approve a repair for the maker.

Ask for [evidence of the workshop’s authority](../learn/identity-and-authority.md) before describing it as an authorised repairer. A valid signature alone cannot establish legal identity, product authenticity or regulatory compliance.

## 3. Decide who supplies each part

Put a person or provider beside each job you need. Follow the links for the terms a developer or provider might use.

| Job | Who will do it? |
|---|---|
| Design the customer page and manage staff accounts and permissions | |
| [Check product details](../profiles/reviewing-readiness.md) and store the supporting documents | |
| [Find the records and show what checked out](../learn/evidence-and-freshness.md) | |
| Hold the [keys](../learn/custody.md#the-four-keys) that let the business sign and approve changes | |
| Pay to publish, send each change and keep [evidence of publication](architecture.md#how-a-reader-checks-publication) | |
| Run or arrange access to the **index**, the service that helps readers find product records | |
| Keep signed repair statements in a **registry** and publish a reference to each if needed | |
| Keep the [address printed on the label](../identifiers.md) working | |
| Respond to failures, export records and restore them from backups | |

Ask a provider to confirm which of these jobs they cover. Being able to read a passport on a public service does not give your business permission to publish there. Check [access to the hosted services](../deployment.md) before relying on them.

If your team will build or run any part, [choose the software and services](choose-components-and-services.md). An index still needs an app for staff to enter changes. Developers can [try the registry locally](../operate/README.md#local-registry-demo) or [build a compatible service](../implement/roles/registry.md).

## 4. Plan production responsibilities

Assign owners and record decisions and evidence before estimating delivery and operating costs.

| Area | Decision to record | Owner | Evidence |
|---|---|---|---|
| Permissions and keys | Who may approve each change? How will you replace the keys if a staff member leaves? | | |
| Service access | Which provider will accept records from you? What access and support have they agreed to? | | |
| Interrupted changes | How will staff [check an interrupted publication](../operate/publish-with-the-writer.md#when-the-index-refuses-a-state) before trying again? What if two people edit at once? | | |
| Backups and recovery | Can you restore both the public history and the private evidence and make the next change? | | |
| Customer support | What does the page say when a record is missing? Who can the customer ask? | | |
| Software changes | Who tracks versions, updates the product rules and checks that older labels still work? | | |

Ask for separate estimates for building the app, connecting existing systems, running the service, storing and recovering files, helping customers and paying to publish. Include label printing, licences for product numbers and any independent assessments you need. [Count publication fees for one jersey](what-the-ledger-adds.md#what-it-costs) before estimating the whole range.

## 5. Check dependencies before committing

Check [what works today](status.md) and [which questions remain open](../operate/limitations.md#open-questions-in-the-standard). For example, the standard describes [how to share restricted information](../packages/how-the-writer-works.md#the-owner-tier), but your business still has to decide what evidence gives someone access. For each feature you depend on, name the person who will confirm it works before you promise it to customers.

Production readiness depends on your product and operating model. A published package, passing example or working demonstration provides evidence for a part, not readiness of the whole platform.

## Your platform brief

Complete these sentences with the people who will run the service. Give the result and the two tables above to your team or a provider.

1. We will start with **[product and number of items]**. When **[customer]** scans the label, they should be able to answer **[question]**.
2. **[Person or business]** supplies the details. **[Person]** checks them against **[records]**. We keep **[private details]** out of the public view.
3. We will use **[product number and web address]**. **[Person]** confirms we can use them and keeps the address working.
4. **[People]** may make **[changes]**. **[Person]** pays for them and keeps the evidence. We expect **[number of changes]** per item.
5. Our team will run **[parts of the service]**. **[Provider]** has agreed to supply **[remaining parts]** at **[cost]**.
6. If a customer spots a mistake or the page stops working, **[person]** will **[action]**.
7. We still need **[decision or evidence]** from **[person]** by **[date]**.
8. Before we print labels, we will check that **[customer task]**, **[correction]** and **[recovery after a failure]** all work.

Ask the developer to record the [product profile and version](../profiles/README.md), [software versions](status.md#published-versions), service addresses and agreed permissions alongside the brief. They can then [create a passport](app-quick-start.md) or [connect an existing product system](connect-your-catalogue.md). Whoever runs the service can [check it is ready for customers](../operate/production-readiness.md).
