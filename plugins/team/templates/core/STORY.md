# <KEY>: <name>

Approved: spec <YYYY-MM-DD> · design <YYYY-MM-DD | recheck | none> · screens <YYYY-MM-DD | recheck | none>

## Spec

### Purpose
<who has what problem, and what gets better; 1–2 sentences>

### Goals
- <result the user can see>

### Acceptance criteria
- AC1: <condition with real values>, <action> → <visible result>

### Out of scope
- <what someone could expect and will not get>

### Replaces
- <KEY> <AC2, AC3 | all>: <what changes and why>

### Risks
- <risk> → <how it is handled>

### Assumptions
- <what is taken as true without an answer>

## Design

### Approach
<how the change fits the system and why this way; one short paragraph>

### Contracts
```
<endpoint, event or function: full field names and types, response, errors>
```

### Data
```sql
<the change, then its rollback>
```

## Screens

### Flow
```
<screen> → <action> → <screen>
           └ error: <what happens>
```

### Layout
```
<wireframe, small screen>

<wireframe, large screen>
```

### States
- Empty: <what shows, exact wording>
- Loading: <…>
- Success: <…>
- Bad input: <…>
- System error: <…>
- No permission: <…>

## Decisions

- <YYYY-MM-DD>: <choice>, not <alternative>: <why>
