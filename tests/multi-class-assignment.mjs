import assert from 'node:assert/strict';
import {eligibleStudents,suggestStudentAssignment,checkMultiClassAssignments} from '../docs/multi-class-assignment.mjs';
import {groupPages,includedPages} from '../docs/page-grouping.mjs';

const classes=[
 {classNo:1,startNo:1,endNo:3,missingNos:[]},
 {classNo:2,startNo:1,endNo:3,missingNos:[3]},
 {classNo:3,startNo:1,endNo:3,missingNos:[]}
];
const roster=[
 {classNo:1,number:1,name:'김가'},
 {classNo:1,number:2,name:'이가'},
 {classNo:2,number:1,name:'박나'},
 {classNo:2,number:2,name:'최나'},
 {classNo:2,number:3,name:'결번학생'},
 {classNo:3,number:1,name:'선택안함'}
];
const eligible=eligibleStudents(classes,roster,[1,2]);
assert.equal(eligible.length,4);
assert.equal(suggestStudentAssignment({recognizedNo:'26-10101',recognizedName:'김가'},eligible).classNo,1);
assert.equal(suggestStudentAssignment({recognizedNo:'26-10202',recognizedName:'최나'},eligible).number,2);
assert.equal(suggestStudentAssignment({recognizedNo:'1',recognizedName:'박나'},eligible).classNo,2);
assert.equal(suggestStudentAssignment({recognizedNo:'1',recognizedName:''},eligible),null,'동일 번호 여러 반은 자동 배정하지 않음');
assert.equal(suggestStudentAssignment({recognizedNo:'26-10101',recognizedName:'박나'},eligible),null,'학번과 이름이 서로 다르면 자동 배정하지 않음');
assert.equal(suggestStudentAssignment({recognizedNo:'26-10301'},eligible),null,'선택하지 않은 반은 자동 배정하지 않음');
assert.equal(suggestStudentAssignment({recognizedNo:'',recognizedName:'최나'},eligible).number,2);
const one=eligibleStudents(classes,roster,[1]);
assert.equal(suggestStudentAssignment({recognizedNo:'1'},one).number,1,'기존 한 반 업로드 지원');
const pages=[
 {start:true,role:'front',pageNo:1},
 {start:false,role:'strategy',pageNo:2},
 {start:true,role:'front',pageNo:3},
 {start:false,role:'test',pageNo:4},
 {start:true,role:'front',pageNo:5,excluded:true}
];
const g=groupPages(includedPages(pages));
const assigned=[
 {...g[0],classNo:1,number:1},
 {...g[1],classNo:2,number:1}
];
let test=checkMultiClassAssignments(assigned,classes,roster,[1,2]);
assert.equal(test.ready,true);
assert.deepEqual(test.assigned,['1:1','2:1'],'다른 반 같은 번호는 중복 아님');
test=checkMultiClassAssignments([assigned[0],assigned[0]],classes,roster,[1,2]);
assert.equal(test.ready,false);
assert.match(test.blockers.join(' '),/중복/);
test=checkMultiClassAssignments(assigned,classes,roster,[1,2],[{classNo:2,assignedNo:1}]);
assert.equal(test.ready,false);
assert.match(test.blockers.join(' '),/이미 PDF/);
test=checkMultiClassAssignments([{...assigned[0],classNo:3}],classes,roster,[1,2]);
assert.equal(test.ready,false);
test=checkMultiClassAssignments([{...assigned[0],classNo:2,number:3}],classes,roster,[1,2]);
assert.equal(test.ready,false,'결번 학생은 저장 불가');
test=checkMultiClassAssignments([{...assigned[0],number:0}],classes,roster,[1,2]);
assert.equal(test.ready,false,'번호 미지정은 저장 불가');
console.log('통과: 다중 학급 학생 식별, 반별 같은 번호 허용, 결번·중복·기존 제출 차단');
